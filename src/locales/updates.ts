import type { Messages } from '../i18n'

export const updateMessages: Messages = {
  软件更新: ['Software updates', 'ソフトウェア更新'],
  自动更新: ['Automatic updates', '自動更新'],
  '启动后及每隔 6 小时检查一次。安装版在正常退出时更新，便携版仅提示下载。': [
    'Check after launch and every 6 hours. Installed copies update on quit. Portable copies show a download link.',
    '起動後と6時間ごとに確認します。インストール版は通常の終了時に更新し、ポータブル版はダウンロード先を表示します。',
  ],
  '从 GitHub Releases 检查正式版。': [
    'Check GitHub Releases for stable versions.',
    'GitHub Releases で正式版を確認します。',
  ],
  重试: ['Retry', '再試行'],
  检查更新: ['Check for updates', '更新を確認'],
  '正在检查并验证更新…': ['Checking and verifying updates…', '更新を確認して検証しています…'],
  '发现新版本 {version}': ['Version {version} is available', '新しいバージョン {version} があります'],
  下载更新: ['Download update', '更新をダウンロード'],
  查看下载: ['View downloads', 'ダウンロード先を開く'],
  '已验证 {version}，将在正常退出后安装。': [
    'Version {version} verified. It will install when you quit.',
    'バージョン {version} を検証しました。通常の終了時にインストールします。',
  ],
  准备就绪: ['Ready', '準備完了'],
  '已是最新版本。': ['Folby is up to date.', '最新のバージョンです。'],
  '无法检查或验证更新，请稍后重试。': [
    'Could not check or verify the update. Try again later.',
    '更新の確認または検証に失敗しました。後でもう一度お試しください。',
  ],
  '更新未完成，将保留当前版本。': [
    'Update failed. Your current version is still installed.',
    '更新できませんでした。現在のバージョンを引き続き使用します。',
  ],
}
