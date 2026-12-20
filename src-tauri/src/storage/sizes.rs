//! Preflight compressed image headers without rasterizing or allocating from
//! an untrusted size. These are resource limits, not full codec validation.
//! The WebView still decodes the image and can reject corrupt compressed data.

const MAX_EDGE: u32 = 32_768;
const MAX_PIXELS: u64 = 64_000_000;
const MAX_FRAMES: u32 = 4096;
const MAX_ANIMATION_PIXELS: u64 = 512_000_000;
const BAD: &str = "图片格式不受支持或文件不完整";
const BIG: &str = "图片尺寸过大，请缩小至 6400 万像素以内且单边不超过 32768 像素";
const ANIMATION: &str = "动画帧数或总像素过多，请缩小图片或缩短动画";

type Result<T> = std::result::Result<T, &'static str>;

fn take<'a>(input: &mut &'a [u8], n: usize) -> Result<&'a [u8]> {
    let (part, tail) = input.split_at_checked(n).ok_or(BAD)?;
    *input = tail;
    Ok(part)
}

fn at<const N: usize>(bytes: &[u8], start: usize) -> Result<[u8; N]> {
    bytes
        .get(start..)
        .and_then(|s| s.first_chunk())
        .copied()
        .ok_or(BAD)
}

fn big32(bytes: &[u8], offset: usize) -> Result<u32> {
    Ok(u32::from_be_bytes(at(bytes, offset)?))
}

fn big16(bytes: &[u8], offset: usize) -> Result<u32> {
    Ok(u16::from_be_bytes(at(bytes, offset)?) as u32)
}

fn little16(bytes: &[u8], offset: usize) -> Result<u32> {
    Ok(u16::from_le_bytes(at(bytes, offset)?) as u32)
}

fn little24(bytes: &[u8], offset: usize) -> Result<u32> {
    let [a, b, c] = at(bytes, offset)?;
    Ok(u32::from_le_bytes([a, b, c, 0]))
}

fn little32(bytes: &[u8], offset: usize) -> Result<u32> {
    Ok(u32::from_le_bytes(at(bytes, offset)?))
}

fn area(width: u32, height: u32) -> Result<u64> {
    if width == 0 || height == 0 {
        return Err(BAD);
    }
    let pixels = u64::from(width) * u64::from(height);
    if width > MAX_EDGE || height > MAX_EDGE || pixels > MAX_PIXELS {
        return Err(BIG);
    }
    Ok(pixels)
}

fn frames(canvas: u64, count: u32) -> Result<()> {
    if count == 0 || canvas == 0 {
        return Err(BAD);
    }
    if count > MAX_FRAMES || canvas * u64::from(count) > MAX_ANIMATION_PIXELS {
        return Err(ANIMATION);
    }
    Ok(())
}

pub(super) fn inspect(extension: &str, bytes: &[u8]) -> Result<()> {
    match extension {
        "png" => png(bytes),
        "jpg" => jpeg(bytes),
        "gif" => gif(bytes),
        "webp" => webp(bytes),
        "bmp" => bmp(bytes),
        "avif" => avif(bytes),
        _ => Err(BAD),
    }
}

fn png(bytes: &[u8]) -> Result<()> {
    if big32(bytes, 8)? != 13 || bytes.get(12..16) != Some(b"IHDR") {
        return Err(BAD);
    }
    let size = area(big32(bytes, 16)?, big32(bytes, 20)?)?;
    let mut input = bytes.get(33..).ok_or(BAD)?;
    let mut seen = 0;
    let mut image = false;
    while !input.is_empty() {
        let head = take(&mut input, 8)?;
        let data = take(&mut input, big32(head, 0)? as usize)?;
        take(&mut input, 4)?; // CRC is checked by the image decoder.
        match &head[4..] {
            b"acTL" => frames(size, big32(data, 0)?)?,
            b"fcTL" => {
                area(big32(data, 4)?, big32(data, 8)?)?;
                seen += 1;
                frames(size, seen)?;
            }
            b"IDAT" => image = true,
            b"IEND" if image => return Ok(()),
            _ => (),
        }
    }
    Err(BAD)
}

fn jpeg(bytes: &[u8]) -> Result<()> {
    let mut input = bytes.get(2..).ok_or(BAD)?;
    let mut frame = false;
    while !input.is_empty() {
        if take(&mut input, 1)?[0] != 0xff {
            return Err(BAD);
        }
        while input.first() == Some(&0xff) {
            take(&mut input, 1)?;
        }
        let marker = take(&mut input, 1)?[0];
        if marker == 0xda && frame {
            // Scan data may be progressive. Its byte stuffing and entropy
            // coding are the decoder's concern; require an end marker.
            return if input.windows(2).any(|s| s == b"\xff\xd9") {
                Ok(())
            } else {
                Err(BAD)
            };
        }
        if matches!(marker, 0xd0..=0xd8 | 0x01) {
            continue;
        }
        let len = big16(input, 0)? as usize;
        if len < 2 {
            return Err(BAD);
        }
        let segment = take(&mut input, len)?;
        if matches!(marker, 0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf) {
            area(big16(segment, 5)?, big16(segment, 3)?)?;
            frame = true;
        }
    }
    Err(BAD)
}

fn color_table(input: &mut &[u8], flags: u8) -> Result<()> {
    if flags & 128 != 0 {
        take(input, 6 << (flags & 7))?;
    }
    Ok(())
}

fn gif(bytes: &[u8]) -> Result<()> {
    let mut size = area(little16(bytes, 6)?, little16(bytes, 8)?)?;
    let mut input = bytes.get(13..).ok_or(BAD)?;
    color_table(&mut input, bytes[10])?;
    let mut seen = 0;
    while !input.is_empty() {
        match take(&mut input, 1)?[0] {
            0x3b => return frames(size, seen),
            0x21 => {
                take(&mut input, 1)?;
            }
            0x2c => {
                let desc = take(&mut input, 9)?;
                let width = little16(desc, 4)?;
                let height = little16(desc, 6)?;
                size = size.max(area(
                    width + little16(desc, 0)?,
                    height + little16(desc, 2)?,
                )?);
                seen += 1;
                frames(size, seen)?;
                color_table(&mut input, desc[8])?;
                take(&mut input, 1)?; // LZW minimum code size
            }
            _ => return Err(BAD),
        }
        loop {
            let len = take(&mut input, 1)?[0];
            if len == 0 {
                break;
            }
            take(&mut input, len.into())?;
        }
    }
    Err(BAD)
}

fn webp(bytes: &[u8]) -> Result<()> {
    let mut input = bytes.get(12..).ok_or(BAD)?;
    let mut size = 0;
    let mut seen = 0;
    while !input.is_empty() {
        let head = take(&mut input, 8)?;
        let len = little32(head, 4)? as usize;
        let data = take(&mut input, len)?;
        if !len.is_multiple_of(2) {
            take(&mut input, 1)?;
        }
        let pixels = match &head[..4] {
            b"VP8X" => area(1 + little24(data, 4)?, 1 + little24(data, 7)?)?,
            b"VP8 " if data.get(3..6) == Some(&[0x9d, 0x01, 0x2a]) => {
                area(little16(data, 6)? & 0x3fff, little16(data, 8)? & 0x3fff)?
            }
            b"VP8L" if data.first() == Some(&0x2f) => {
                let header = little32(data, 1)?;
                area(1 + (header & 0x3fff), 1 + ((header >> 14) & 0x3fff))?
            }
            b"ANMF" => {
                seen += 1;
                area(1 + little24(data, 6)?, 1 + little24(data, 9)?)?
            }
            _ => continue,
        };
        size = size.max(pixels);
        frames(size, seen.max(1))?;
    }
    frames(size, seen.max(1))
}

fn bmp(bytes: &[u8]) -> Result<()> {
    match little32(bytes, 14)? {
        12 => area(little16(bytes, 18)?, little16(bytes, 20)?)?,
        40.. => area(
            i32::from_le_bytes(at(bytes, 18)?).unsigned_abs(),
            i32::from_le_bytes(at(bytes, 22)?).unsigned_abs(),
        )?,
        _ => return Err(BAD),
    };
    Ok(())
}

// AVIF stores dimensions in ISO-BMFF item property boxes. Ignore compressed
// payloads and never search arbitrary data for four-byte marker strings.
fn avif(bytes: &[u8]) -> Result<()> {
    fn boxes(mut input: &[u8], depth: u8, largest: &mut u64) -> Result<()> {
        if depth > 6 {
            return Err(BAD);
        }
        while !input.is_empty() {
            let head = take(&mut input, 8)?;
            let length = match big32(head, 0)? {
                0 => input.len(),
                1 => {
                    let extended = u64::from_be_bytes(at(take(&mut input, 8)?, 0)?);
                    usize::try_from(extended.checked_sub(16).ok_or(BAD)?).map_err(|_| BAD)?
                }
                len => len.checked_sub(8).ok_or(BAD)? as usize,
            };
            let data = take(&mut input, length)?;
            match &head[4..] {
                b"meta" => boxes(data.get(4..).ok_or(BAD)?, depth + 1, largest)?,
                b"iprp" | b"ipco" | b"moov" | b"trak" => boxes(data, depth + 1, largest)?,
                b"ispe" => *largest = (*largest).max(area(big32(data, 4)?, big32(data, 8)?)?),
                b"tkhd" if data.len() >= 8 => {
                    let w = big32(data, data.len() - 8)? >> 16;
                    let h = big32(data, data.len() - 4)? >> 16;
                    if w > 0 && h > 0 {
                        *largest = (*largest).max(area(w, h)?);
                    }
                }
                _ => (),
            }
        }
        Ok(())
    }
    let mut largest = 0;
    boxes(bytes, 0, &mut largest)?;
    frames(largest, 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn common_photo_sizes_fit_but_extreme_dimensions_or_frame_counts_do_not() {
        assert!(area(9504, 6336).is_ok());
        assert_eq!(area(8000, 8000), Ok(64_000_000));
        assert_eq!(area(8000, 8001), Err(BIG));
        assert_eq!(area(32769, 1), Err(BIG));
        assert_eq!(area(u32::MAX, u32::MAX), Err(BIG));
        assert_eq!(frames(1, 4097), Err(ANIMATION));
        assert!(frames(1920 * 1080, 240).is_ok());
        assert_eq!(frames(1920 * 1080, 250), Err(ANIMATION));
    }

    #[test]
    fn valid_low_resolution_headers_are_accepted_across_codecs() {
        let icon = include_bytes!("../../icons/32x32.png");
        assert!(png(icon).is_ok());
        assert!(webp(include_bytes!("../../../examples/插图/湖上.webp")).is_ok());
        assert!(gif(b"GIF89a\x01\0\x01\0\0\0\0\x2c\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;").is_ok());
        assert!(jpeg(
            b"\xff\xd8\xff\xe0\0\x05abc\xff\xc2\0\x08\x08\0\x10\0\x20\x01\xff\xda\0\x02\xff\xd9"
        )
        .is_ok());
        let mut bitmap = [0u8; 54];
        bitmap[14] = 40;
        bitmap[18] = 12;
        bitmap[22..26].copy_from_slice(&(-20i32).to_le_bytes());
        assert!(bmp(&bitmap).is_ok());
        assert!(avif(b"\0\0\0\x14ispe\0\0\0\0\0\0\x01\0\0\0\x02\0").is_ok());
    }

    #[test]
    fn declared_pixel_cost_is_checked_before_compressed_data() {
        let mut png_header = include_bytes!("../../icons/32x32.png").to_vec();
        png_header[16..20].copy_from_slice(&u32::MAX.to_be_bytes());
        assert_eq!(png(&png_header), Err(BIG));
        assert_eq!(gif(b"GIF89a\xff\xff\xff\xff\0\0\0"), Err(BIG));
        assert_eq!(
            jpeg(b"\xff\xd8\xff\xc0\0\x08\x08\x7f\xff\x7f\xff\x01"),
            Err(BIG)
        );
        assert_eq!(
            webp(b"RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0\xff\xff\xff\0\0\0"),
            Err(BIG)
        );
        assert_eq!(
            avif(b"\0\0\0\x14ispe\0\0\0\0\xff\xff\xff\xff\0\0\x02\0"),
            Err(BIG)
        );
        let mut bitmap = [0u8; 26];
        bitmap[14] = 40;
        bitmap[18] = 12;
        bitmap[22..26].copy_from_slice(&i32::MIN.to_le_bytes());
        assert_eq!(bmp(&bitmap), Err(BIG));
    }

    #[test]
    fn truncated_or_malformed_inputs_cannot_index_out_of_bounds() {
        for ext in ["png", "jpg", "gif", "bmp", "webp", "avif"] {
            for length in 0..128 {
                let _ = inspect(ext, &vec![0xff; length]);
                let _ = inspect(ext, &vec![0; length]);
            }
        }
        assert!(avif(b"\0\0\0\x01meta\xff\xff\xff\xff\xff\xff\xff\xff").is_err());
    }
}
