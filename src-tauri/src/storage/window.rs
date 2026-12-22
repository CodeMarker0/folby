//! Keep normal bounds across maximize, minimize and fullscreen transitions.
//! Geometry changes update memory only. Normal exit or an update writes once.
use super::{disk, Storage};
use serde::{Deserialize, Serialize};
use std::{path::Path, sync::Mutex};
use tauri::{
    App, AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize, Window, WindowEvent,
};

const FILE: &str = "window.json";
const LIMIT: usize = 4096;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
struct Display {
    name: Option<String>,
    origin: [i32; 2],
}

struct Screen {
    display: Display,
    left: i32,
    top: i32,
    width: u32,
    height: u32,
    scale: f64,
}

impl Screen {
    fn from_monitor(m: &Monitor) -> Option<Self> {
        let work = m.work_area();
        let scale = m.scale_factor();
        if work.size.width == 0 || work.size.height == 0 || !(0.25..=16.).contains(&scale) {
            return None;
        }
        Some(Self {
            display: Display {
                name: m.name().cloned(),
                origin: [m.position().x, m.position().y],
            },
            left: work.position.x,
            top: work.position.y,
            width: work.size.width,
            height: work.size.height,
            scale,
        })
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
struct Placement {
    display: Display,
    // Logical offsets relative to the work area, not the virtual desktop.
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    maximized: bool,
}

impl Placement {
    fn capture(window: &Window) -> Option<Self> {
        let screen = Screen::from_monitor(&window.current_monitor().ok()??)?;
        let pos = window.outer_position().ok()?;
        let size = window.inner_size().ok()?;
        if size.width == 0 || size.height == 0 {
            return None;
        }
        Some(Self {
            display: screen.display,
            x: (pos.x as f64 - screen.left as f64) / screen.scale,
            y: (pos.y as f64 - screen.top as f64) / screen.scale,
            width: size.width as f64 / screen.scale,
            height: size.height as f64 / screen.scale,
            maximized: window.is_maximized().ok()?,
        })
    }

    fn update(&mut self, current: Self, moving: bool) {
        if current.maximized {
            self.display = current.display;
            self.maximized = true;
            return;
        }
        // WM_WINDOWPOSCHANGED precedes WM_SIZE. The old maximize flag can
        // still be in effect when a move also changed the window's size.
        if moving
            && ((current.width - self.width).abs() > 1.
                || (current.height - self.height).abs() > 1.)
        {
            return;
        }
        *self = current;
    }

    fn read(file: &Path) -> Option<Self> {
        let bytes = disk::read_record(file, LIMIT).ok()?;
        let p: Self = serde_json::from_slice(&bytes).ok()?;
        (p.x.abs() <= 65536.
            && p.y.abs() <= 65536.
            && (1.0..=65536.).contains(&p.width)
            && (1.0..=65536.).contains(&p.height))
        .then_some(p)
    }

    fn screen<'a>(&self, screens: &'a [Screen]) -> Option<&'a Screen> {
        screens
            .iter()
            .find(|s| s.display == self.display)
            .or_else(|| {
                screens
                    .iter()
                    .find(|s| self.display.name.is_some() && self.display.name == s.display.name)
            })
    }

    fn fit(
        &self,
        screen: &Screen,
        center: bool,
        frame: [f64; 2],
        min: [f64; 2],
    ) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
        let scale = screen.scale;
        let axis = |start: i32, span: u32, pos: f64, size: f64, border: f64, minimum: f64| {
            let available = span.saturating_sub((border * scale).round() as u32).max(1);
            let size = ((size.max(minimum) * scale).round() as u32).clamp(1, available);
            let free = available - size;
            let offset = if center {
                free / 2
            } else {
                ((pos * scale).round() as u32).min(free)
            };
            (start.saturating_add(offset as i32), size)
        };
        let (x, width) = axis(
            screen.left,
            screen.width,
            self.x,
            self.width,
            frame[0],
            min[0],
        );
        let (y, height) = axis(
            screen.top,
            screen.height,
            self.y,
            self.height,
            frame[1],
            min[1],
        );
        (
            PhysicalPosition::new(x, y),
            PhysicalSize::new(width, height),
        )
    }

    fn apply(&self, window: &Window) -> tauri::Result<()> {
        let screens: Vec<_> = window
            .available_monitors()?
            .iter()
            .filter_map(Screen::from_monitor)
            .collect();
        let matched = self.screen(&screens);
        let primary = window
            .primary_monitor()
            .ok()
            .flatten()
            .as_ref()
            .and_then(Screen::from_monitor);
        let Some(target) = matched.or(primary.as_ref()).or(screens.first()) else {
            return Ok(());
        };
        let inner = window.inner_size()?;
        let outer = window.outer_size()?;
        let scale = window.scale_factor()?;
        let frame = [
            outer.width.saturating_sub(inner.width) as f64 / scale,
            outer.height.saturating_sub(inner.height) as f64 / scale,
        ];
        let min = window
            .config()
            .app
            .windows
            .iter()
            .find(|w| w.label == window.label())
            .map(|w| {
                [
                    w.min_width.unwrap_or_default(),
                    w.min_height.unwrap_or_default(),
                ]
            })
            .unwrap_or_default();
        let (pos, size) = self.fit(target, matched.is_none(), frame, min);
        #[cfg(windows)]
        {
            // Move onto the right DPI first, then apply the client size.
            window.set_position(pos)?;
            window.set_size(size)?;
        }
        #[cfg(not(windows))]
        {
            window.set_size(size.to_logical::<f64>(target.scale))?;
            window.set_position(pos.to_logical::<f64>(target.scale))?;
        }
        if self.maximized {
            window.maximize()?;
        }
        Ok(())
    }
}

struct Memory {
    saved: Option<Placement>,
    current: Mutex<Option<Placement>>,
}

pub(crate) fn restore(app: &App) {
    let Some(main) = app.get_webview_window("main") else {
        return;
    };
    let window = main.as_ref().window();
    let file = app.state::<Storage>().0.data.join(FILE);
    let saved = Placement::read(&file);
    if let Some(layout) = &saved {
        let _ = layout.apply(&window);
    }
    let current = saved.clone().or_else(|| Placement::capture(&window));
    app.manage(Memory {
        saved,
        current: Mutex::new(current),
    });
}

pub(crate) fn remember(window: &Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }
    let Some(memory) = window.try_state::<Memory>() else {
        return;
    };
    if !window.is_visible().unwrap_or(false)
        || window.is_minimized().unwrap_or(true)
        || window.is_fullscreen().unwrap_or(true)
    {
        return;
    }
    let Some(layout) = Placement::capture(window) else {
        return;
    };
    if let Ok(mut previous) = memory.current.lock() {
        match previous.as_mut() {
            Some(old) => old.update(layout, matches!(event, WindowEvent::Moved(_))),
            None => *previous = Some(layout),
        }
    };
}

pub(crate) fn save(app: &AppHandle) {
    if let (Some(memory), Some(storage)) = (app.try_state::<Memory>(), app.try_state::<Storage>()) {
        let Some(layout) = memory.current.lock().ok().and_then(|s| s.clone()) else {
            return;
        };
        if memory.saved.as_ref() != Some(&layout) {
            let _ = disk::write_json(&storage.0.data.join(FILE), &layout, LIMIT);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn laptop() -> Screen {
        Screen {
            display: Display {
                name: Some("Laptop".into()),
                origin: [0, 0],
            },
            left: 0,
            top: 32,
            width: 1600,
            height: 1000,
            scale: 1.,
        }
    }

    fn layout() -> Placement {
        Placement {
            display: laptop().display,
            x: 120.,
            y: 80.,
            width: 804.,
            height: 580.,
            maximized: false,
        }
    }

    const MIN: [f64; 2] = [660., 460.];

    #[test]
    fn keeps_the_same_display_after_dpi_and_origin_change() {
        let second = Screen {
            left: -2400,
            top: -80,
            width: 2400,
            height: 1500,
            display: Display {
                name: Some("Laptop".into()),
                origin: [-2400, -80],
            },
            scale: 1.5,
        };
        let p = layout();
        let screens = [second];
        let m = p.screen(&screens).unwrap();
        let (pos, size) = p.fit(m, false, [0., 0.], MIN);
        assert_eq!(pos, PhysicalPosition::new(-2220, 40));
        assert_eq!(size, PhysicalSize::new(1206, 870));
        let duplicates = [screens.into_iter().next().unwrap(), laptop()];
        assert_eq!(p.screen(&duplicates).unwrap().left, 0);
    }

    #[test]
    fn centers_on_primary_when_external_display_is_unplugged() {
        let mut p = layout();
        p.display = Display {
            name: Some("Docked".into()),
            origin: [4096, 0],
        };
        assert!(p.screen(&[laptop()]).is_none());
        let (pos, size) = p.fit(&laptop(), true, [16., 40.], MIN);
        assert_eq!(pos, PhysicalPosition::new(390, 222));
        assert_eq!(size, PhysicalSize::new(804, 580));
    }

    #[test]
    fn fits_the_work_area_including_the_frame_and_taskbar() {
        let mut p = layout();
        p.x = 9999.;
        p.y = -9999.;
        p.width = 9.;
        p.height = 5000.;
        let (pos, size) = p.fit(&laptop(), false, [16., 40.], MIN);
        assert_eq!(pos, PhysicalPosition::new(924, 32));
        assert_eq!(size, PhysicalSize::new(660, 960));
        let tiny = Screen {
            width: 600,
            height: 400,
            ..laptop()
        };
        assert_eq!(
            p.fit(&tiny, false, [16., 40.], MIN).0,
            PhysicalPosition::new(0, 32)
        );
    }

    #[test]
    fn maximizing_never_overwrites_the_normal_bounds() {
        let mut p = layout();
        let mut transition = Placement {
            x: 0.,
            y: 0.,
            width: 1600.,
            height: 1000.,
            ..layout()
        };
        p.update(transition.clone(), true);
        assert_eq!(p, layout());
        transition.maximized = true;
        p.update(transition, false);
        assert_eq!(
            p,
            Placement {
                maximized: true,
                ..layout()
            }
        );
        p.update(layout(), false);
        assert_eq!(p, layout());
    }

    #[test]
    fn ignores_missing_corrupt_oversized_and_out_of_range_records() {
        let tmp = tempfile::tempdir().unwrap();
        let file = disk::canonical(tmp.path()).unwrap().join(FILE);
        assert_eq!(Placement::read(&file), None);
        std::fs::write(&file, b"{").unwrap();
        assert_eq!(Placement::read(&file), None);
        std::fs::write(&file, vec![b' '; LIMIT + 1]).unwrap();
        assert_eq!(Placement::read(&file), None);
        let mut p = layout();
        p.width = 0.;
        disk::write_json(&file, &p, LIMIT).unwrap();
        assert_eq!(Placement::read(&file), None);
        p.width = 804.;
        p.maximized = true;
        disk::write_json(&file, &p, LIMIT).unwrap();
        assert_eq!(Placement::read(&file), Some(p));
    }
}
