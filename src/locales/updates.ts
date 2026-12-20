import type { Messages } from '../i18n'

export const updateMessages: Messages = {
  软件更新: ['Software updates', 'ソフトウェア更新'],
  自动更新: ['Automatic updates', '自動更新'],
  '每 6 小时检查一次': ['Check every 6 hours', '6 時間ごとに確認'],
  重试: ['Retry', '再試行'],
  检查更新: ['Check for updates', '更新を確認'],
  '正在检查更新…': ['Checking for updates…', '更新を確認中…'],
  '发现新版本 {version}': ['Version {version} is available', '新しいバージョン {version} があります'],
  下载更新: ['Download update', '更新をダウンロード'],
  查看下载: ['View downloads', 'ダウンロード先を開く'],
  '退出后安装 {version}': ['Installing {version} on quit', '終了時に {version} をインストール'],
  准备就绪: ['Ready', '準備完了'],
  '已是最新版本。': ['Folby is up to date.', '最新のバージョンです。'],
  无法检查或验证更新: ['Couldn’t check or verify the update', '更新の確認または検証に失敗しました'],
  '更新未完成，将保留当前版本。': [
    'Update failed. Your current version is still installed.',
    '更新できませんでした。現在のバージョンを引き続き使用します。',
  ],
}
