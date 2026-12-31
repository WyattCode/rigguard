/**
 * One sentence per well-known program: what it is, and what stops working while it is not running.
 * Only programs that can be told apart by name are listed; anything else gets no text rather than a guess.
 * Each name is tested on its own, first match wins, so the specific patterns come first.
 */
const TABLE: [RegExp, string][] = [
  // Input methods before the chat apps they share a name with.
  [/wetype|微信输入法/i, '微信输入法。禁用后可能无法输入中文。'],
  [/sogou.*(pinyin|input|ime|cloud)|sgtool|搜狗输入法|搜狗拼音/i, '搜狗输入法。禁用后可能无法输入中文。'],
  [/baidupinyin|百度输入法/i, '百度输入法。禁用后可能无法输入中文。'],
  [/iflyime|讯飞输入法/i, '讯飞输入法。禁用后可能无法输入中文。'],
  [/qqpinyin|qqwubi|qq拼音|qq五笔/i, 'QQ 输入法。禁用后可能无法输入中文。'],
  [/^ctfmon/i, 'Windows 的输入法组件。禁用后可能无法输入中文。'],

  // Security.
  [/securityhealth|msmpeng|windows defender|windows security|windows 安全/i, 'Windows 自带的安全防护。'],
  [/huorong|hipstray|hipsdaemon|火绒/i, '火绒安全软件。'],
  [/360safe|360tray|360sd|zhudongfangyu|360安全卫士|360杀毒/i, '360 安全软件。'],
  [/qqpcmgr|qqpctray|qqpcrtp|腾讯电脑管家/i, '腾讯电脑管家。'],
  [/kxetray|kxescore|金山毒霸/i, '金山毒霸。'],
  [/kaspersky|bitdefender|\beset\b|avast|\bavg\b|norton|mcafee/i, '安全防护软件。'],

  // Browsers and their updaters.
  [/msedgewebview|webview2/i, 'Edge WebView2，用于显示软件界面，由使用它的软件启动。'],
  [/edge ?update/i, 'Edge 浏览器的更新服务。关闭自启后，Edge 不再自动更新。'],
  [/microsoftedgeautolaunch|^msedge$|microsoft edge/i, 'Edge 浏览器。关闭自启后不影响使用，首次打开稍慢。'],
  [/googleupdate|google ?updater|^gupdatem?$/i, 'Google 软件的更新服务。关闭自启后，Chrome 等软件不再自动更新。'],
  [/googlechromeautolaunch|^chrome$|google chrome/i, 'Chrome 浏览器。关闭自启后不影响使用，首次打开稍慢。'],
  [/firefox/i, 'Firefox 浏览器。关闭自启后不影响使用。'],
  [/360se|360chrome|360浏览器/i, '360 浏览器。关闭自启后不影响使用。'],
  [/qqbrowser|qq浏览器/i, 'QQ 浏览器。关闭自启后不影响使用。'],
  [/sogouexplorer|搜狗浏览器/i, '搜狗浏览器。关闭自启后不影响使用。'],

  // Music and video, before the chat apps (qqmusic, qqlive).
  [/qqmusic|qq音乐/i, 'QQ 音乐。关闭自启后，使用时需手动打开。'],
  [/cloudmusic|网易云音乐/i, '网易云音乐。关闭自启后，使用时需手动打开。'],
  [/kugou|酷狗/i, '酷狗音乐。关闭自启后，使用时需手动打开。'],
  [/kuwo|酷我/i, '酷我音乐。关闭自启后，使用时需手动打开。'],
  [/spotify/i, 'Spotify 音乐。关闭自启后，使用时需手动打开。'],
  [/qiyi|爱奇艺/i, '爱奇艺。关闭自启后，使用时需手动打开。'],
  [/youku|优酷/i, '优酷。关闭自启后，使用时需手动打开。'],
  [/qqlive|腾讯视频/i, '腾讯视频。关闭自启后，使用时需手动打开。'],
  [/bilibili|哔哩哔哩/i, '哔哩哔哩。关闭自启后，使用时需手动打开。'],

  // Chat and meetings.
  [/wechatdevtools|微信开发者工具/i, '微信开发者工具，用于开发小程序。'],
  [/wxwork|wecom|企业微信/i, '企业微信。关闭自启后无法接收消息，手动打开后恢复。'],
  [/wechat|weixin|微信/i, '微信。关闭自启后无法接收消息，手动打开后恢复。'],
  [/qqprotect/i, 'QQ 附带的安全防护服务。'],
  [/^qq$|^qqnt$|腾讯qq|tencent qq/i, 'QQ。关闭自启后无法接收消息，手动打开后恢复。'],
  [/dingtalk|钉钉/i, '钉钉。关闭自启后无法接收消息，手动打开后恢复。'],
  [/feishu|飞书|^lark$/i, '飞书。关闭自启后无法接收消息，手动打开后恢复。'],
  [/ms-?teams|microsoft teams|^teams$/i, 'Microsoft Teams。关闭自启后无法接收消息和会议提醒，手动打开后恢复。'],
  [/^slack$/i, 'Slack。关闭自启后无法接收消息，手动打开后恢复。'],
  [/discord/i, 'Discord。关闭自启后无法接收消息，手动打开后恢复。'],
  [/telegram/i, 'Telegram。关闭自启后无法接收消息，手动打开后恢复。'],
  [/skype/i, 'Skype。关闭自启后无法接收来电和消息，手动打开后恢复。'],
  [/wemeet|腾讯会议/i, '腾讯会议。关闭自启后，会议前需手动打开。'],
  [/^zoom$|zoom ?(meetings|workplace)/i, 'Zoom 会议。关闭自启后，会议前需手动打开。'],

  // Cloud drives and downloads.
  [/onedrive/i, 'OneDrive 网盘同步。禁用后文件不再同步到云端，本地文件不受影响。'],
  [/baidunetdisk|yundetectservice|百度网盘/i, '百度网盘。禁用后不再后台上传和下载。'],
  [/aliyundrive|^adrive$|阿里云盘/i, '阿里云盘。禁用后不再后台上传和下载。'],
  [/^quark|夸克/i, '夸克。禁用后不再后台上传和下载。'],
  [/dropbox/i, 'Dropbox 网盘同步。禁用后文件不再同步到云端。'],
  [/googledrive|google drive/i, 'Google Drive 网盘同步。禁用后文件不再同步到云端。'],
  [/icloud/i, 'iCloud 同步。禁用后照片和文件不再同步。'],
  [/nutstore|坚果云/i, '坚果云同步。禁用后文件不再同步到云端。'],
  [/weiyun|微云/i, '腾讯微云。禁用后文件不再同步到云端。'],
  [/^thunder$|xunlei|xlservice|迅雷/i, '迅雷下载工具。禁用后不再后台下载。'],
  [/^idman$|internet download manager/i, 'IDM 下载工具。禁用后不再接管浏览器下载。'],
  [/qbittorrent|utorrent|bittorrent/i, 'BT 下载工具。禁用后不再后台上传和下载。'],

  // Game platforms.
  [/^vgc$|^vgtray$|riot vanguard/i, '拳头游戏的反作弊程序。禁用后，《无畏契约》等游戏需重启电脑后才能进入。'],
  [/^steam$|steamwebhelper|steam client|steamservice/i, 'Steam 游戏平台。关闭自启后，游戏不再后台更新，启动游戏时会自动打开。'],
  [/epicgames|epic games/i, 'Epic 游戏平台。关闭自启后，游戏不再后台更新，启动游戏时会自动打开。'],
  [/wegame/i, 'WeGame 游戏平台。关闭自启后，游戏不再后台更新。'],
  [/battle\.net|battlenet/i, '暴雪战网。关闭自启后，游戏不再后台更新。'],
  [/eadesktop|eabackgroundservice|^ea app$|^origin$|originwebhelper/i, 'EA 游戏平台。关闭自启后，游戏不再后台更新。'],
  [/ubisoft ?connect|^upc$|^uplay/i, '育碧游戏平台。关闭自启后，游戏不再后台更新。'],
  [/gog ?galaxy/i, 'GOG 游戏平台。关闭自启后，游戏不再后台更新。'],
  [/^mumu|^nemu/i, 'MuMu 安卓模拟器的后台服务。禁用后模拟器可能无法打开。'],
  [/gamingservices|xboxapp|xbox|gamebar/i, 'Xbox 游戏组件（Windows 自带）。禁用后 Xbox 游戏和录屏快捷键可能无法使用。'],

  // Office and creative.
  [/wpscloudsvr|wpscenter|ksolaunch/i, 'WPS Office 的后台程序，负责云文档同步和消息推送。关闭自启后不影响 WPS 使用。'],
  [/officeclicktorun|clicktorun/i, 'Microsoft Office 的更新和授权服务。禁用后 Office 可能无法更新或打开。'],
  [/adobe ?(arm|update|genuine|ipc ?broker|desktop service|gc ?client)|acrotray|^armsvc$|agsservice|agmservice|ccxprocess|coresync|creative cloud/i, 'Adobe 的后台组件，负责更新、授权检查和同步。关闭自启后由 Adobe 软件按需启动。'],
  [/(^|\.)dreamina|即梦/i, '即梦，AI 图片和视频生成工具。关闭自启后不影响使用。'],
  [/^notion$/i, 'Notion 笔记。关闭自启后不影响使用。'],
  [/evernote|印象笔记/i, '印象笔记。关闭自启后笔记不再后台同步。'],
  [/youdao|有道/i, '有道的软件（词典、笔记或翻译）。关闭自启后，划词翻译等功能需手动打开后使用。'],

  // Graphics, audio and peripherals: switching these off can lose a hardware feature.
  [/^(dsaservice|dsatray|dsaupdateservice)|intel.*driver.*support assistant/i, 'Intel 驱动更新助手。禁用后不再提醒驱动更新。'],
  [/^esrv(_svc)?$|^sursvc$/i, 'Intel 的使用数据收集程序，随驱动助手安装。禁用后不影响使用。'],
  [/^rstmwservice|^iastor/i, 'Intel 快速存储技术的服务，管理硬盘阵列和加速。禁用后硬盘故障时可能没有提醒。'],
  [/^auep/i, 'AMD 的用户体验计划，收集驱动的使用数据。禁用后不影响使用。'],
  [/^atie[cs][lr]xx/i, 'AMD 显卡驱动的组件，处理显示器插拔和热键。'],
  [/nvcontainer|^nvdisplay|^nvsphelper|nvidia|nvbackend|geforce/i, 'NVIDIA 显卡驱动的附带程序，负责控制面板、录像和驱动更新。禁用后录像等功能可能无法使用。显示不受影响。'],
  [/radeonsoftware|amdrsserv|amd software|amd external events|^cncmd$|^amdow$/i, 'AMD 显卡驱动的附带程序，负责控制面板、录像和驱动更新。禁用后录像等功能可能无法使用。显示不受影响。'],
  [/^amdnoisesuppression/i, 'AMD 的麦克风降噪。禁用后降噪功能失效。'],
  [/amd3dvcache/i, 'AMD 处理器的调度服务，影响游戏性能。受 iSweep 保护。'],
  [/igfx|intel\(r\)|intel ?(graphics|driver|management|rapid|arc)|^igcc/i, 'Intel 的硬件组件。禁用后对应的硬件功能可能失效。'],
  [/sonic ?studio|^ss[23]svc/i, '华硕 Sonic Studio 音效。禁用后音效设置不生效。'],
  [/realtek|^rtk|rthdvcpl|nahimic|dolby|maxxaudio|^waves|^dts(apo|audio)/i, '声卡的音效组件。禁用后音效设置、耳机插拔识别可能失效。'],
  [/synaptics|^syntp|^elan|etdctrl/i, '触摸板驱动组件。禁用后手势等功能可能失效。'],
  [/razer/i, '雷蛇外设软件。禁用后自定义的按键、灯效可能失效。'],
  [/lghub|logi ?options|logibolt|logitech|^logi$/i, '罗技外设软件。禁用后自定义的按键、灯效可能失效。'],
  [/^icue|corsair/i, '海盗船外设软件。禁用后自定义的灯效、风扇曲线可能失效。'],
  [/steelseries/i, '赛睿外设软件。禁用后自定义的按键、灯效可能失效。'],
  [/ngenuity|hyperx/i, 'HyperX 外设软件。禁用后自定义的按键、灯效可能失效。'],
  [/stream ?deck/i, 'Stream Deck 控制台的软件。禁用后按键无法使用。'],
  [/wacom|huion|xp-?pen|pentablet/i, '数位板驱动。禁用后压感和快捷键可能失效。'],
  [/nzxt ?cam|^nzxt/i, 'NZXT CAM，控制水冷、风扇和灯效。禁用后恢复为默认的转速和灯效。'],
  [/^l-?connect/i, '联力 L-Connect，控制风扇和灯效。禁用后恢复为默认的转速和灯效。'],
  [/masterplus|cooler ?master/i, '酷冷至尊的外设和散热软件。禁用后自定义的灯效可能失效。'],
  [/signalrgb|openrgb/i, '灯效控制软件。禁用后灯效可能保持当前状态。'],
  [/^fancontrol$/i, '风扇控制软件。禁用后风扇恢复为主板默认的转速。'],
  [/hwinfo|hwmonitor|aida64|core ?temp/i, '硬件温度监控工具。禁用后不显示温度。'],
  [/samsung ?magician/i, '三星固态硬盘的管理工具。禁用后不影响硬盘使用。'],
  [/diskinfo/i, '硬盘健康监控工具。禁用后不再提醒硬盘异常。'],
  [/^killer ?(network|control|intelligence|analytics|aps)|xtendsoft/i, 'Killer 网卡的流量管理软件。禁用后不影响上网。'],
  [/msi ?afterburner/i, '微星 Afterburner，显卡超频和监控。禁用后自定义的风扇曲线和超频不生效。'],
  [/^rtss(hookswatcher|hooksloader.*)?$|rivatuner/i, '游戏帧数显示和限制工具，随 Afterburner 安装。禁用后不显示游戏帧数。'],
  [/^ledkeeper|mystic_light/i, '微星灯效服务。禁用后灯效可能保持当前状态。'],
  [/gigabyte ?control ?center|rgb ?fusion|easytune|aorus ?engine|^gbt_/i, '技嘉的控制软件，控制灯效、风扇和驱动更新。禁用后灯效可能保持当前状态。'],
  [/alienware ?command ?center|^awcc/i, '外星人控制中心，控制灯效、风扇和性能模式。禁用后可能恢复为默认设置。'],
  [/dell ?display ?manager|^ddm$/i, '戴尔显示器管理工具，用于窗口分屏和亮度调节。禁用后这些功能无法使用。'],
  [/omen ?(gaming ?hub|command ?center)|^omencommandcenter/i, '惠普暗影精灵的控制中心，控制灯效、风扇和性能模式。禁用后可能恢复为默认设置。'],
  [/hp ?touchpoint|touchpointanalytics/i, '惠普的使用数据收集服务。禁用后不影响使用。'],
  [/hp ?hotkey|^hphotkey|^hpsysinfo/i, '惠普快捷键服务。禁用后 Fn 快捷键可能失效。'],
  [/hp ?support ?(assistant|solutions)|^hpsa(_service|appservice)?$/i, '惠普支持助手。禁用后不再提醒驱动更新。'],
  [/predatorsense|nitrosense/i, '宏碁游戏本的控制中心，控制风扇和性能模式。禁用后可能恢复为默认设置。'],
  [/legion ?(zone|space)|^lzservice|拯救者/i, '联想拯救者的控制软件，控制性能模式和灯效。禁用后可能恢复为默认设置。'],
  [/^imcontrollerservice|system interface foundation/i, '联想的系统接口服务，联想电脑管家通过它读取硬件信息。禁用后联想电脑管家可能无法使用。'],
  [/lenovo ?(fn|hotkey|utility)|^lenovoutility|^tphkload/i, '联想的快捷键组件。禁用后 Fn 快捷键和摄像头、麦克风开关可能失效。'],
  [/xiaomi ?pc ?manager|小米电脑管家/i, '小米电脑管家。禁用后不再提醒更新，和手机的互传功能可能无法使用。'],
  [/^asuscertservice/i, '华硕软件的证书服务，Armoury Crate 等华硕软件通过它验证。禁用后这些软件可能无法打开。'],
  [/^atkexcomsvc|^asuscomsvc|^axsp$/i, '华硕主板的硬件读取服务，Armoury Crate 通过它读取温度和转速。禁用后可能无法读取相关数据。'],
  [/^acpowernotification/i, '华硕 Armoury Crate 的组件，监测电源的接入状态。'],
  [/^asusoptimization/i, '华硕笔记本的快捷键服务。禁用后 Fn 快捷键可能失效。'],
  [/^asus(system(analysis|diagnosis)|softwaremanager|linknear|linkremote|switch)|myasus/i, 'MyASUS 的组件，负责系统诊断、软件更新和连接手机。禁用后 MyASUS 的对应功能无法使用。'],
  [/^roglive/i, '华硕 ROG 的后台服务，Armoury Crate 通过它更新内容。'],
  [/\baura ?(service|wallpaper|sync)|^aurawallpaper/i, '华硕 Aura 灯效的组件。禁用后灯效同步可能失效。'],
  [/ddr light|sonixddr/i, '内存条的灯效控制服务。禁用后内存灯效可能失效。'],
  [/asusfancontrol/i, '华硕风扇控制服务。受 iSweep 保护。'],
  [/driverhub|^adu$/i, '华硕 DriverHub，检查和推送驱动更新。禁用后不再提醒驱动更新。'],
  [/^noisecancelingengine/i, '华硕 AI 降噪，过滤麦克风和扬声器的噪音。禁用后降噪功能失效。'],
  [/armoury|asus_framework|lightingservice/i, '华硕 Armoury Crate，控制灯效和性能模式。禁用后灯效可能保持当前状态。'],
  [/msi ?center|dragon ?center|mystic ?light/i, '微星控制中心，控制灯效和性能模式。禁用后灯效和性能模式可能不生效。'],
  [/lenovo ?vantage|lenovopcmanager|联想电脑管家/i, '联想电脑管家。禁用后不再提醒驱动更新，快捷键功能可能受影响。'],
  [/supportassist|dell ?(update|digital delivery|techhub)/i, '戴尔的支持和更新程序。禁用后不再提醒驱动更新。'],
  [/huawei ?pc ?manager|^hwpcmanager|matebookservice|honor ?pc ?manager|^hnpcmanager|华为电脑管家|荣耀电脑管家|^pcmanager$/i, '电脑管家类软件。禁用后不再提醒更新，部分快捷功能可能受影响。'],
  [/wallpaper ?engine|^wallpaper(32|64)$/i, 'Wallpaper Engine 动态壁纸。禁用后壁纸恢复为静态。'],

  // Remote access and networking: other things depend on these being up.
  [/sunlogin|向日葵/i, '向日葵远程控制。禁用后其他设备无法连接本机。'],
  [/todesk/i, 'ToDesk 远程控制。禁用后其他设备无法连接本机。'],
  [/teamviewer/i, 'TeamViewer 远程控制。禁用后其他设备无法连接本机。'],
  [/anydesk|rustdesk|parsec/i, '远程控制软件。禁用后其他设备无法连接本机。'],
  [/tightvnc|tvnserver|realvnc|ultravnc|winvnc|vncserver/i, 'VNC 远程控制服务。禁用后其他设备无法连接本机。'],
  [/^uu_service$|uu ?加速器/i, '网易 UU 加速器的后台服务。禁用后加速功能可能无法使用。'],
  [/gameviewer/i, 'UU 远程。禁用后其他设备无法连接本机。受 iSweep 保护。'],
  [/clash|mihomo|v2ray|sing-box|shadowsocks|nekoray/i, '网络代理工具。禁用后需要代理的网站无法访问。'],
  [/tailscale|zerotier|wireguard|forticlient|openvpn/i, 'VPN 或组网工具。禁用后无法连接对应的网络。'],

  // Developer and AI tools.
  [/docker/i, 'Docker。禁用后容器不会启动，使用时需手动打开。'],
  [/vmware|virtualbox|vboxsvc/i, '虚拟机软件的后台服务。禁用后虚拟机可能无法联网或打开。'],
  [/postgres|mysql|mariadb|mongod|^redis|sql ?server|sqlservr/i, '数据库服务。禁用后依赖它的软件或网站无法连接。'],
  [/ollama/i, 'Ollama，本地 AI 模型运行工具。禁用后依赖它的工具无法连接。'],
  [/^openai\.codex$/i, 'OpenAI 的桌面应用（ChatGPT、Codex）。关闭自启后不影响使用。'],
  [/^codex$|codex-computer-use/i, 'Codex（OpenAI 的编程助手）。关闭自启后不影响使用。'],
  [/^claude$/i, 'Claude 桌面版。关闭自启后不影响使用。'],
  [/chatgpt/i, 'ChatGPT 桌面版。关闭自启后不影响使用，使用快捷键前需先打开。'],
  [/^code$|visual studio code/i, 'VS Code 编辑器。'],
  [/^cursor$|^qoder$|^antigravity$/i, '代码编辑器。'],
  [/jetbrains ?toolbox/i, 'JetBrains Toolbox，管理和更新开发工具。关闭自启后不影响使用。'],
  [/github ?desktop/i, 'GitHub Desktop。关闭自启后不影响使用。'],

  // Small tools that only work while running.
  [/^everything$/i, 'Everything 文件搜索。禁用后搜索前需重新建立索引。'],
  [/powertoys/i, 'PowerToys 工具集。禁用后快捷键和小工具均无法使用。'],
  [/snipaste|pixpin|sharex|lightshot/i, '截图工具。禁用后截图快捷键无法使用。'],
  [/^ditto$/i, 'Ditto 剪贴板工具。禁用后不再记录剪贴板历史。'],
  [/utools|quicker|listary|autohotkey/i, '快捷启动或快捷键工具。禁用后快捷键无法使用。'],
  [/translucenttb|rainmeter/i, '桌面美化工具。禁用后桌面恢复为系统默认外观。'],
  [/1password|bitwarden|keepass|lastpass/i, '密码管理器。禁用后不再自动填写密码。'],
  [/^f\.?lux$/i, 'f.lux 护眼工具。禁用后不再自动调整屏幕色温。'],

  // Cleaners and the like.
  [/ccleaner/i, 'CCleaner 清理软件的后台监控。禁用后不影响软件使用。'],
  [/ludashi|鲁大师/i, '鲁大师。禁用后不再弹出硬件温度和推荐消息。'],
  [/drivergenius|驱动精灵|drivethelife|驱动人生/i, '驱动管理软件。禁用后不再提醒驱动更新。'],
  [/flashhelper|flash ?center|flash中心/i, 'Flash 中心的后台服务，负责 Flash 更新和消息推送。'],

  // Parts of Windows and common runtimes.
  [/phoneexperiencehost|yourphone|phone ?link|手机连接/i, '手机连接（Windows 自带），在电脑上接收手机通知和短信。禁用后无法在电脑上接收手机通知。'],
  [/^widgets?$|widgetservice/i, '小组件（Windows 自带），在任务栏显示天气和资讯。'],
  [/cortana/i, 'Cortana 语音助手（Windows 自带）。'],
  [/github copilot/i, 'GitHub Copilot，AI 编程助手。'],
  [/copilot/i, 'Copilot 助手。关闭自启后不影响使用。'],
  [/jusched|jucheck|java ?update/i, 'Java 的更新检查。关闭自启后 Java 不再自动更新。'],
  [/itunes ?helper|apple ?mobile ?device|applepush|bonjour/i, 'Apple 设备服务，用于 iPhone 连接和 iTunes 同步。禁用后可能无法识别设备。']
];

// When no name is recognised, the maker alone still says something for hardware vendors.
const BY_MAKER: [RegExp, string][] = [
  [/nvidia/i, 'NVIDIA 显卡驱动的组件。禁用后对应的显卡功能可能失效。'],
  [/advanced micro devices/i, 'AMD 驱动的组件。禁用后对应的硬件功能可能失效。'],
  [/^intel\b/i, 'Intel 驱动的组件。禁用后对应的硬件功能可能失效。'],
  [/realtek/i, 'Realtek 声卡或网卡的组件。禁用后对应的硬件功能可能失效。'],
  [/^asus/i, '华硕主板或配件的组件。禁用后对应的功能可能失效。'],
  [/^micro-star|^msi\b/i, '微星主板或配件的组件。禁用后对应的功能可能失效。'],
  [/giga-?byte/i, '技嘉主板或配件的组件。禁用后对应的功能可能失效。'],
  [/^lenovo/i, '联想电脑自带的组件。禁用后对应的功能可能失效。'],
  [/^dell\b/i, '戴尔电脑自带的组件。禁用后对应的功能可能失效。'],
  [/^hp\b|hewlett/i, '惠普电脑自带的组件。禁用后对应的功能可能失效。'],
  [/^acer\b/i, '宏碁电脑自带的组件。禁用后对应的功能可能失效。'],
  [/^huawei|^honor\b/i, '电脑自带的组件。禁用后对应的功能可能失效。'],
  [/^logitech|^corsair|^steelseries|^razer/i, '外设软件的组件。禁用后自定义的按键、灯效可能失效。']
];

/** Names people know, for programs that register under one nobody would recognise. */
const PRODUCTS: [RegExp, string][] = [
  [/^gameviewer/i, 'UU 远程'],
  [/^(mumu|nemu)/i, 'MuMu 模拟器'],
  [/^googleupdate(r)?$/i, 'Google 更新程序'],
  [/^amdnoisesuppression/i, 'AMD 降噪'],
  [/^rtkauduservice|^rthdvcpl/i, 'Realtek 声卡'],
  [/^razerappengine/i, '雷蛇外设软件'],
  [/^securityhealth/i, 'Windows 安全中心'],
  [/^msmpeng$/i, 'Windows 安全防护'],
  [/^wetype/i, '微信输入法'],
  [/^(sogoucloud|sgtool|sogouimebroker)/i, '搜狗输入法'],
  [/^hipstray|^hipsdaemon/i, '火绒安全'],
  [/^360tray|^zhudongfangyu/i, '360 安全卫士'],
  [/^qqpctray|^qqpcrtp/i, '腾讯电脑管家'],
  [/^baidunetdisk|^yundetectservice/i, '百度网盘'],
  [/^sunloginclient|^sunloginservice/i, '向日葵远程控制'],
  [/^wpscloudsvr|^wpscenter|^ksolaunch/i, 'WPS 云服务'],
  [/^cncmd$|^amdow$|^radeonsoftware/i, 'AMD 显卡软件'],
  [/^tvnserver/i, 'TightVNC 远程控制'],
  [/^igfxtray|^igfxem|^igcctray/i, 'Intel 显卡'],
  [/^lghub/i, '罗技 G HUB'],
  [/^phoneexperiencehost/i, '手机连接'],
  [/^jusched/i, 'Java 更新检查'],
  [/^(feishu|lark)$/i, '飞书'],
  [/(^|\.)dreamina/i, '即梦'],
  [/^(adu|asus ?driverhub)$/i, '华硕 DriverHub'],
  [/^asuscertservice/i, '华硕证书服务'],
  [/^sonixddr/i, '内存灯效服务'],
  [/^atkexcomsvc|^asuscomsvc|^axsp$/i, '华硕硬件读取服务'],
  [/^lightingservice/i, '华硕灯效服务'],
  [/^acpowernotification/i, '华硕电源状态监测'],
  [/^armoury(crate|socketserver|swagent)/i, '华硕 Armoury Crate'],
  [/^roglive/i, '华硕 ROG Live 服务'],
  [/^nvdisplay\.container|^nvcontainer/i, 'NVIDIA 显卡服务'],
  [/^ledkeeper/i, '微星灯效服务'],
  [/^msiafterburner/i, '微星 Afterburner'],
  [/^rtss(hookswatcher|hooksloader.*)?$/i, 'RivaTuner 帧数显示'],
  [/^imcontrollerservice/i, '联想系统接口服务'],
  [/^(dsaservice|dsatray)/i, 'Intel 驱动更新助手'],
  [/^auepmaster/i, 'AMD 用户体验计划'],
  [/^esrv(_svc)?$|^sursvc$/i, 'Intel 使用数据收集'],
  [/^noisecancelingengine/i, '华硕 AI 降噪'],
  [/^wechat(appex)?$|^weixin$/i, '微信'],
  [/^dingtalk$/i, '钉钉'],
  [/^wxwork$/i, '企业微信'],
  [/^cloudmusic$/i, '网易云音乐'],
  [/^qqmusic$/i, 'QQ 音乐']
];

/** The familiar name of a program, when its own would mean nothing to most people. */
export function productName(names: (string | undefined)[]): string | undefined {
  // A scheduled task is called by its folder and name; the name alone counts too.
  const clean = names.flatMap((n) => {
    const whole = (typeof n === 'string' ? n : '').trim().replace(/\.(exe|lnk)$/i, '');
    return [whole, whole.slice(whole.lastIndexOf('\\') + 1)];
  });
  return PRODUCTS.find(([re]) => clean.some((n) => re.test(n)))?.[1];
}

/** Names are tried in the order given; file extensions and surrounding spaces are ignored. */
export function aboutProgram(names: (string | undefined)[], maker?: string): string | undefined {
  const clean = names.map((n) => (typeof n === 'string' ? n : '').trim().replace(/\.(exe|lnk)$/i, '')).filter(Boolean);
  for (const [re, text] of TABLE) if (clean.some((n) => re.test(n))) return text;
  if (typeof maker === 'string') for (const [re, text] of BY_MAKER) if (re.test(maker.trim())) return text;
  return undefined;
}
