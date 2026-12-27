/** Plain-language descriptions of common background items. Anything absent here is reported as unknown. */
const KNOWN: { match: RegExp; name: string; what: string; note: string; /** Unrelated services share this prefix; each is named on its own. */ each?: boolean }[] = [
  { match: /^com\.google\.(keystone|GoogleUpdater)/i, name: 'Google 更新器', what: '自动更新检查', note: '检查 Chrome 等 Google 软件的更新' },
  { match: /^com\.microsoft\.(update|autoupdate)/i, name: 'Microsoft 自动更新', what: '自动更新检查', note: '检查 Office 等微软软件的更新' },
  { match: /^com\.microsoft\.OneDrive/i, name: 'OneDrive', what: '网盘后台服务', note: '同步和更新 OneDrive' },
  { match: /^com\.adobe\./i, name: 'Adobe', what: '后台服务', note: 'Adobe 软件的更新和授权服务' },
  { match: /^com\.dropbox\./i, name: 'Dropbox', what: '网盘后台服务', note: '同步和更新 Dropbox' },
  { match: /^us\.zoom\./i, name: 'Zoom', what: '后台服务', note: 'Zoom 的更新和辅助服务' },
  { match: /^com\.docker\./i, name: 'Docker', what: '后台服务', note: 'Docker 运行容器需要的辅助服务' },
  { match: /^com\.valvesoftware\./i, name: 'Steam', what: '后台服务', note: 'Steam 的维护服务' },
  { match: /^com\.tencent\.lemon/i, name: '腾讯柠檬清理', what: '后台监控', note: '柠檬清理的常驻监控' },
  { match: /^homebrew\.mxcl\./i, name: 'Homebrew 服务', what: '后台服务', note: '用 brew services 启动的服务', each: true },
]

export const describe = (label: string) => KNOWN.find((k) => k.match.test(label))

/** Remote control, input methods, VPN and security tools: never suggested for closing. */
export const KEEP = new RegExp(
  [
    // Input methods and key remapping
    'sogou|inputmethod|squirrel|rime|fcitx|karabiner',
    // Remote control
    'remote|vnc|teamviewer|anydesk|todesk|sunlogin|oray|splashtop|logmein|parsec',
    // VPN, proxies and company network access
    'vpn|tailscale|wireguard|anyconnect|cisco|globalprotect|paloalto|fortinet|forticlient|zscaler|netskope|surge|clash|v2ray|shadowsocks|proxifier|warp',
    // Security and device management
    'antivirus|security|firewall|littlesnitch|objective-see|crowdstrike|falcon|sentinelone|carbonblack|sophos|\\beset\\b|kaspersky|bitdefender|malwarebytes|mcafee|norton|symantec|avast|wdav|jamf|kandji|mosyle',
  ].join('|'),
  'i',
)

const INTERPRETER = /^(sh|bash|zsh|dash|ksh|env|osascript|python[\d.]*|ruby|perl|node|open)$/

/**
 * What a background item really starts. For a script launcher such as /bin/sh that is the script,
 * not the launcher, which is the same for everything.
 */
export function target(program: string | undefined, rest: string[]): string | undefined {
  if (!program) return undefined
  const launcher = program.split('/').pop() ?? ''
  if (!INTERPRETER.test(launcher) || !rest.length) return program
  const script = rest.find((a) => /^(\/|~\/|\.\/)/.test(a))
  if (script) return script
  const inline = `${launcher} ${rest.join(' ')}`.replace(/\s+/g, ' ')
  return inline.length > 120 ? `${inline.slice(0, 120)}…` : inline
}
