/**
 * One sentence per well-known program: what it is, and what stops working while it is not running.
 * Only programs that can be told apart by name are listed; anything else gets no text rather than a guess.
 * Each name is tested on its own, first match wins, so the specific patterns come first.
 */
const TABLE: [RegExp, string][] = [
  // Input methods before the chat apps they share a name with.
  [/wetype|微信输入法/i, '微信输入法。不运行时可能打不了中文。'],
  [/sogou.*(pinyin|input|ime|cloud)|sgtool|搜狗输入法|搜狗拼音/i, '搜狗输入法。不运行时可能打不了中文。'],
  [/baidupinyin|百度输入法/i, '百度输入法。不运行时可能打不了中文。'],
  [/iflyime|讯飞输入法/i, '讯飞输入法。不运行时可能打不了中文。'],
  [/qqpinyin|qqwubi|qq拼音|qq五笔/i, 'QQ 输入法。不运行时可能打不了中文。'],
  [/^ctfmon/i, 'Windows 的输入法组件。不运行时可能打不了中文。'],

  // Security.
  [/securityhealth|msmpeng|windows defender|windows security|windows 安全/i, 'Windows 自带的安全防护。'],
  [/huorong|hipstray|hipsdaemon|火绒/i, '火绒安全软件。'],
  [/360safe|360tray|360sd|zhudongfangyu|360安全卫士|360杀毒/i, '360 安全软件。'],
  [/qqpcmgr|qqpctray|qqpcrtp|腾讯电脑管家/i, '腾讯电脑管家。'],
  [/kxetray|kxescore|金山毒霸/i, '金山毒霸。'],
  [/kaspersky|bitdefender|\beset\b|avast|\bavg\b|norton|mcafee/i, '安全防护软件。'],

  // Browsers and their updaters.
  [/msedgewebview|webview2/i, 'Edge WebView2，不少软件用它显示界面，由用到它的软件启动。'],
  [/edge ?update/i, 'Edge 浏览器的更新服务。不自动运行时，Edge 不会自己更新。'],
  [/microsoftedgeautolaunch|^msedge$|microsoft edge/i, 'Edge 浏览器。不自动启动时照常使用，只是第一次打开稍慢。'],
  [/googleupdate|google ?updater|^gupdatem?$/i, 'Google 软件的更新服务。不自动运行时，Chrome 等软件不会自己更新。'],
  [/googlechromeautolaunch|^chrome$|google chrome/i, 'Chrome 浏览器。不自动启动时照常使用，只是第一次打开稍慢。'],
  [/firefox/i, 'Firefox 浏览器。不自动启动时照常使用。'],
  [/360se|360chrome|360浏览器/i, '360 浏览器。不自动启动时照常使用。'],
  [/qqbrowser|qq浏览器/i, 'QQ 浏览器。不自动启动时照常使用。'],
  [/sogouexplorer|搜狗浏览器/i, '搜狗浏览器。不自动启动时照常使用。'],

  // Music and video, before the chat apps (qqmusic, qqlive).
  [/qqmusic|qq音乐/i, 'QQ 音乐。不自动启动时，要听歌再手动打开。'],
  [/cloudmusic|网易云音乐/i, '网易云音乐。不自动启动时，要听歌再手动打开。'],
  [/kugou|酷狗/i, '酷狗音乐。不自动启动时，要听歌再手动打开。'],
  [/kuwo|酷我/i, '酷我音乐。不自动启动时，要听歌再手动打开。'],
  [/spotify/i, 'Spotify 音乐。不自动启动时，要听歌再手动打开。'],
  [/qiyi|爱奇艺/i, '爱奇艺。不自动启动时，要看视频再手动打开。'],
  [/youku|优酷/i, '优酷。不自动启动时，要看视频再手动打开。'],
  [/qqlive|腾讯视频/i, '腾讯视频。不自动启动时，要看视频再手动打开。'],
  [/bilibili|哔哩哔哩/i, '哔哩哔哩。不自动启动时，要看视频再手动打开。'],

  // Chat and meetings.
  [/wechatdevtools|微信开发者工具/i, '微信开发者工具，开发小程序用。'],
  [/wxwork|wecom|企业微信/i, '企业微信。不自动启动时收不到消息，手动打开后恢复。'],
  [/wechat|weixin|微信/i, '微信。不自动启动时收不到消息，手动打开后恢复。'],
  [/qqprotect/i, 'QQ 附带的安全防护服务。'],
  [/^qq$|^qqnt$|腾讯qq|tencent qq/i, 'QQ。不自动启动时收不到消息，手动打开后恢复。'],
  [/dingtalk|钉钉/i, '钉钉。不自动启动时收不到消息，手动打开后恢复。'],
  [/feishu|飞书|^lark$/i, '飞书。不自动启动时收不到消息，手动打开后恢复。'],
  [/ms-?teams|microsoft teams|^teams$/i, 'Microsoft Teams。不自动启动时收不到消息和会议提醒，手动打开后恢复。'],
  [/^slack$/i, 'Slack。不自动启动时收不到消息，手动打开后恢复。'],
  [/discord/i, 'Discord。不自动启动时收不到消息，手动打开后恢复。'],
  [/telegram/i, 'Telegram。不自动启动时收不到消息，手动打开后恢复。'],
  [/skype/i, 'Skype。不自动启动时接不到来电和消息，手动打开后恢复。'],
  [/wemeet|腾讯会议/i, '腾讯会议。不自动启动时，开会前手动打开。'],
  [/^zoom$|zoom ?(meetings|workplace)/i, 'Zoom 会议。不自动启动时，开会前手动打开。'],

  // Cloud drives and downloads.
  [/onedrive/i, 'OneDrive 网盘同步。不运行时文件不会同步到云端，本地文件不受影响。'],
  [/baidunetdisk|yundetectservice|百度网盘/i, '百度网盘。不运行时不会在后台上传下载。'],
  [/aliyundrive|^adrive$|阿里云盘/i, '阿里云盘。不运行时不会在后台上传下载。'],
  [/^quark|夸克/i, '夸克。不运行时不会在后台上传下载。'],
  [/dropbox/i, 'Dropbox 网盘同步。不运行时文件不会同步到云端。'],
  [/googledrive|google drive/i, 'Google Drive 网盘同步。不运行时文件不会同步到云端。'],
  [/icloud/i, 'iCloud 同步。不运行时照片和文件不会同步。'],
  [/nutstore|坚果云/i, '坚果云同步。不运行时文件不会同步到云端。'],
  [/weiyun|微云/i, '腾讯微云。不运行时文件不会同步到云端。'],
  [/^thunder$|xunlei|xlservice|迅雷/i, '迅雷下载。不运行时不会在后台下载。'],
  [/^idman$|internet download manager/i, 'IDM 下载工具。不运行时浏览器里的下载不会交给它。'],
  [/qbittorrent|utorrent|bittorrent/i, 'BT 下载工具。不运行时不会在后台下载和上传。'],

  // Game platforms.
  [/^vgc$|^vgtray$|riot vanguard/i, '拳头游戏的反作弊程序。不在开机时运行，《无畏契约》等游戏要重启电脑才能进。'],
  [/^steam$|steamwebhelper|steam client|steamservice/i, 'Steam 游戏平台。不自动启动时，游戏不会在后台更新，开游戏时它会自己打开。'],
  [/epicgames|epic games/i, 'Epic 游戏平台。不自动启动时，游戏不会在后台更新，开游戏时它会自己打开。'],
  [/wegame/i, 'WeGame 游戏平台。不自动启动时，游戏不会在后台更新。'],
  [/battle\.net|battlenet/i, '暴雪战网。不自动启动时，游戏不会在后台更新。'],
  [/eadesktop|eabackgroundservice|^ea app$|^origin$|originwebhelper/i, 'EA 游戏平台。不自动启动时，游戏不会在后台更新。'],
  [/ubisoft ?connect|^upc$|^uplay/i, '育碧游戏平台。不自动启动时，游戏不会在后台更新。'],
  [/gog ?galaxy/i, 'GOG 游戏平台。不自动启动时，游戏不会在后台更新。'],
  [/^mumu|^nemu/i, 'MuMu 安卓模拟器的后台服务。不运行时模拟器可能打不开。'],
  [/gamingservices|xboxapp|xbox|gamebar/i, 'Xbox 游戏组件（Windows 自带）。不运行时 Xbox 游戏和录屏快捷键可能用不了。'],

  // Office and creative.
  [/wpscloudsvr|wpscenter|ksolaunch/i, 'WPS Office 的后台程序，负责云文档同步和消息推送。不自动运行时 WPS 照常使用。'],
  [/officeclicktorun|clicktorun/i, 'Microsoft Office 的更新和授权服务。不运行时 Office 可能无法更新或打不开。'],
  [/adobe ?(arm|update|genuine|ipc ?broker|desktop service|gc ?client)|acrotray|^armsvc$|agsservice|agmservice|ccxprocess|coresync|creative cloud/i, 'Adobe 的后台组件，负责更新、授权检查和同步。不自动运行时，打开 Adobe 软件会再启动它。'],
  [/(^|\.)dreamina|即梦/i, '即梦，AI 作图和做视频的工具。不自动启动时照常使用。'],
  [/^notion$/i, 'Notion 笔记。不自动启动时照常使用。'],
  [/evernote|印象笔记/i, '印象笔记。不自动启动时笔记不会在后台同步。'],
  [/youdao|有道/i, '有道的软件（词典、笔记或翻译）。不自动启动时，划词翻译等功能要手动打开后才有。'],

  // Graphics, audio and peripherals: switching these off can lose a hardware feature.
  [/^(dsaservice|dsatray|dsaupdateservice)|intel.*driver.*support assistant/i, 'Intel 驱动更新助手。不运行时不会提醒驱动更新。'],
  [/^esrv(_svc)?$|^sursvc$/i, 'Intel 的使用数据收集程序，随驱动助手安装。不运行不影响使用。'],
  [/^rstmwservice|^iastor/i, 'Intel 快速存储技术的服务，管理硬盘阵列和加速。不运行时硬盘出错可能没有提醒。'],
  [/^auep/i, 'AMD 的用户体验计划，收集驱动的使用数据。不运行不影响使用。'],
  [/^atie[cs][lr]xx/i, 'AMD 显卡驱动的组件，处理显示器插拔和热键。'],
  [/nvcontainer|^nvdisplay|^nvsphelper|nvidia|nvbackend|geforce/i, 'NVIDIA 显卡驱动的附带程序，负责控制面板、录像和驱动更新。不运行时录像等功能可能用不了。显示不受影响。'],
  [/radeonsoftware|amdrsserv|amd software|amd external events|^cncmd$|^amdow$/i, 'AMD 显卡驱动的附带程序，负责控制面板、录像和驱动更新。不运行时录像等功能可能用不了。显示不受影响。'],
  [/amd3dvcache/i, 'AMD 处理器的调度服务，影响游戏性能。iGuard 不会关它。'],
  [/igfx|intel\(r\)|intel ?(graphics|driver|management|rapid|arc)|^igcc/i, 'Intel 的硬件组件。不运行时对应的硬件功能可能失效。'],
  [/sonic ?studio|^ss[23]svc/i, '华硕 Sonic Studio 音效。不运行时音效设置不生效。'],
  [/realtek|^rtk|rthdvcpl|nahimic|dolby|maxxaudio|^waves|^dts(apo|audio)/i, '声卡的音效组件。不运行时音效设置、耳机插拔识别可能失效。'],
  [/synaptics|^syntp|^elan|etdctrl/i, '触摸板驱动组件。不运行时手势等功能可能失效。'],
  [/razer/i, '雷蛇外设软件。不运行时自定义的按键、灯效可能失效。'],
  [/lghub|logi ?options|logibolt|logitech|^logi$/i, '罗技外设软件。不运行时自定义的按键、灯效可能失效。'],
  [/^icue|corsair/i, '海盗船外设软件。不运行时自定义的灯效、风扇曲线可能失效。'],
  [/steelseries/i, '赛睿外设软件。不运行时自定义的按键、灯效可能失效。'],
  [/ngenuity|hyperx/i, 'HyperX 外设软件。不运行时自定义的按键、灯效可能失效。'],
  [/stream ?deck/i, 'Stream Deck 控制台的软件。不运行时上面的按键没有反应。'],
  [/wacom|huion|xp-?pen|pentablet/i, '数位板驱动。不运行时压感和快捷键可能失效。'],
  [/nzxt ?cam|^nzxt/i, 'NZXT CAM，控制水冷、风扇和灯效。不运行时回到默认的转速和灯效。'],
  [/^l-?connect/i, '联力 L-Connect，控制风扇和灯效。不运行时回到默认的转速和灯效。'],
  [/masterplus|cooler ?master/i, '酷冷至尊的外设和散热软件。不运行时自定义的灯效可能失效。'],
  [/signalrgb|openrgb/i, '灯效控制软件。不运行时灯效可能停在当前样子。'],
  [/^fancontrol$/i, '风扇控制软件。不运行时风扇回到主板默认的转速。'],
  [/hwinfo|hwmonitor|aida64|core ?temp/i, '硬件温度监控工具。不运行时不显示温度。'],
  [/samsung ?magician/i, '三星固态硬盘的管理工具。不运行不影响硬盘使用。'],
  [/diskinfo/i, '硬盘健康监控工具。不运行时不会提醒硬盘异常。'],
  [/^killer ?(network|control|intelligence|analytics|aps)|xtendsoft/i, 'Killer 网卡的流量管理软件。不运行时照常上网。'],
  [/msi ?afterburner/i, '微星 Afterburner，显卡超频和监控。不运行时设好的风扇曲线和超频不生效。'],
  [/^rtss(hookswatcher|hooksloader.*)?$|rivatuner/i, '游戏里显示帧数和限制帧数的工具，随 Afterburner 安装。不运行时游戏里不显示帧数。'],
  [/^ledkeeper|mystic_light/i, '微星灯效服务。不运行时灯效可能停在当前样子。'],
  [/gigabyte ?control ?center|rgb ?fusion|easytune|aorus ?engine|^gbt_/i, '技嘉的控制软件，控制灯效、风扇和驱动更新。不运行时灯效可能停在当前样子。'],
  [/alienware ?command ?center|^awcc/i, '外星人控制中心，控制灯效、风扇和性能模式。不运行时可能回到默认设置。'],
  [/dell ?display ?manager|^ddm$/i, '戴尔显示器管理工具，窗口分屏和亮度调节。不运行时这些功能用不了。'],
  [/omen ?(gaming ?hub|command ?center)|^omencommandcenter/i, '惠普暗影精灵的控制中心，控制灯效、风扇和性能模式。不运行时可能回到默认设置。'],
  [/hp ?touchpoint|touchpointanalytics/i, '惠普的使用数据收集服务。不运行不影响使用。'],
  [/hp ?hotkey|^hphotkey|^hpsysinfo/i, '惠普快捷键服务。不运行时 Fn 快捷键可能失效。'],
  [/hp ?support ?(assistant|solutions)|^hpsa(_service|appservice)?$/i, '惠普支持助手。不运行时不会提醒驱动更新。'],
  [/predatorsense|nitrosense/i, '宏碁游戏本的控制中心，控制风扇和性能模式。不运行时可能回到默认设置。'],
  [/legion ?(zone|space)|^lzservice|拯救者/i, '联想拯救者的控制软件，调性能模式和灯效。不运行时可能回到默认设置。'],
  [/^imcontrollerservice|system interface foundation/i, '联想的系统接口服务，联想电脑管家靠它读取硬件信息。不运行时联想电脑管家可能用不了。'],
  [/lenovo ?(fn|hotkey|utility)|^lenovoutility|^tphkload/i, '联想的快捷键组件。不运行时 Fn 快捷键和摄像头、麦克风开关可能失效。'],
  [/xiaomi ?pc ?manager|小米电脑管家/i, '小米电脑管家。不运行时不会提醒更新，和手机的互传功能可能用不了。'],
  [/^asuscertservice/i, '华硕软件的证书服务，Armoury Crate 等华硕软件靠它验证。不运行时这些软件可能打不开。'],
  [/^atkexcomsvc|^asuscomsvc|^axsp$/i, '华硕主板的硬件读取服务，Armoury Crate 靠它读取温度和转速。不运行时这些读数可能没有。'],
  [/^acpowernotification/i, '华硕 Armoury Crate 的组件，监测电源的接入状态。'],
  [/^asusoptimization/i, '华硕笔记本的快捷键服务。不运行时 Fn 快捷键可能失效。'],
  [/^asus(system(analysis|diagnosis)|softwaremanager|linknear|linkremote|switch)|myasus/i, 'MyASUS 的组件，负责系统诊断、软件更新和连接手机。不运行时 MyASUS 的对应功能用不了。'],
  [/^roglive/i, '华硕 ROG 的后台服务，Armoury Crate 的内容更新靠它。'],
  [/\baura ?(service|wallpaper|sync)|^aurawallpaper/i, '华硕 Aura 灯效的组件。不运行时灯效同步可能失效。'],
  [/ddr light|sonixddr/i, '内存条的灯效控制服务。不运行时内存灯效可能失效。'],
  [/asusfancontrol/i, '华硕风扇控制服务。iGuard 不会关它。'],
  [/driverhub|^adu$/i, '华硕 DriverHub，检查和推送驱动更新。不运行时不会提醒驱动更新。'],
  [/^noisecancelingengine/i, '华硕 AI 降噪，过滤麦克风和扬声器里的杂音。不运行时没有降噪。'],
  [/armoury|asus_framework|lightingservice/i, '华硕 Armoury Crate，控制灯效和性能模式。不运行时灯效可能停在当前样子。'],
  [/msi ?center|dragon ?center|mystic ?light/i, '微星控制中心，控制灯效和性能模式。不运行时灯效和性能模式可能不生效。'],
  [/lenovo ?vantage|lenovopcmanager|联想电脑管家/i, '联想电脑管家。不运行时不会提醒驱动更新，快捷键功能可能受影响。'],
  [/supportassist|dell ?(update|digital delivery|techhub)/i, '戴尔的支持和更新程序。不运行时不会提醒驱动更新。'],
  [/huawei ?pc ?manager|^hwpcmanager|matebookservice|honor ?pc ?manager|^hnpcmanager|华为电脑管家|荣耀电脑管家|^pcmanager$/i, '电脑管家类软件。不运行时不会提醒更新，部分快捷功能可能受影响。'],
  [/wallpaper ?engine|^wallpaper(32|64)$/i, 'Wallpaper Engine 动态壁纸。不运行时壁纸变回静态。'],

  // Remote access and networking: other things depend on these being up.
  [/sunlogin|向日葵/i, '向日葵远程控制。不运行时别人连不上这台电脑。'],
  [/todesk/i, 'ToDesk 远程控制。不运行时别人连不上这台电脑。'],
  [/teamviewer/i, 'TeamViewer 远程控制。不运行时别人连不上这台电脑。'],
  [/anydesk|rustdesk|parsec/i, '远程控制软件。不运行时别人连不上这台电脑。'],
  [/tightvnc|tvnserver|realvnc|ultravnc|winvnc|vncserver/i, 'VNC 远程控制服务。不运行时别人连不上这台电脑。'],
  [/^uu_service$|uu ?加速器/i, '网易 UU 加速器的后台服务。不运行时加速功能可能用不了。'],
  [/gameviewer/i, 'UU 远程。不运行时别人连不上这台电脑。iGuard 不会关它。'],
  [/clash|mihomo|v2ray|sing-box|shadowsocks|nekoray/i, '网络代理工具。不运行时要走代理的网站会打不开。'],
  [/tailscale|zerotier|wireguard|forticlient|openvpn/i, 'VPN 或组网工具。不运行时连不上对应的网络。'],

  // Developer and AI tools.
  [/docker/i, 'Docker。不运行时容器不会启动，要用时手动打开。'],
  [/vmware|virtualbox|vboxsvc/i, '虚拟机软件的后台服务。不运行时虚拟机可能没有网络或打不开。'],
  [/postgres|mysql|mariadb|mongod|^redis|sql ?server|sqlservr/i, '数据库服务。不运行时用到它的软件或网站会连不上。'],
  [/ollama/i, 'Ollama，在本机运行 AI 模型。不运行时用到它的工具会连不上。'],
  [/^openai\.codex$/i, 'OpenAI 的桌面应用（ChatGPT、Codex）。不自动启动时照常使用。'],
  [/^codex$|codex-computer-use/i, 'Codex（OpenAI 的编程助手）。不自动启动时照常使用。'],
  [/^claude$/i, 'Claude 桌面版。不自动启动时照常使用。'],
  [/chatgpt/i, 'ChatGPT 桌面版。不自动启动时照常使用，快捷键唤起要先打开它。'],
  [/^code$|visual studio code/i, 'VS Code 编辑器。'],
  [/^cursor$|^qoder$|^antigravity$/i, '编程用的编辑器。'],
  [/jetbrains ?toolbox/i, 'JetBrains Toolbox，管理和更新开发工具。不自动启动时照常使用。'],
  [/github ?desktop/i, 'GitHub Desktop。不自动启动时照常使用。'],

  // Small tools that only work while running.
  [/^everything$/i, 'Everything 文件搜索。不运行时搜索要等它重新建立索引。'],
  [/powertoys/i, 'PowerToys 工具集。不运行时它的快捷键和小工具都用不了。'],
  [/snipaste|pixpin|sharex|lightshot/i, '截图工具。不运行时截图快捷键没有反应。'],
  [/^ditto$/i, 'Ditto 剪贴板工具。不运行时不会记录剪贴板历史。'],
  [/utools|quicker|listary|autohotkey/i, '快捷启动或快捷键工具。不运行时它的快捷键没有反应。'],
  [/translucenttb|rainmeter/i, '桌面美化工具。不运行时桌面变回系统默认的样子。'],
  [/1password|bitwarden|keepass|lastpass/i, '密码管理器。不运行时不会自动填写密码。'],
  [/^f\.?lux$/i, 'f.lux 护眼工具。不运行时屏幕色温不会自动调整。'],

  // Cleaners and the like.
  [/ccleaner/i, 'CCleaner 清理软件的后台监控。不运行时软件照常使用。'],
  [/ludashi|鲁大师/i, '鲁大师。不运行时不会弹硬件温度和推荐消息。'],
  [/drivergenius|驱动精灵|drivethelife|驱动人生/i, '驱动管理软件。不运行时不会提醒驱动更新。'],
  [/flashhelper|flash ?center|flash中心/i, 'Flash 中心的后台服务，负责 Flash 更新和消息推送。'],

  // Parts of Windows and common runtimes.
  [/phoneexperiencehost|yourphone|phone ?link|手机连接/i, '手机连接（Windows 自带），在电脑上收手机通知和短信。不运行时电脑上收不到手机通知。'],
  [/^widgets?$|widgetservice/i, '小组件（Windows 自带），任务栏上的天气和资讯。'],
  [/cortana/i, 'Cortana 语音助手（Windows 自带）。'],
  [/github copilot/i, 'GitHub Copilot，写代码时的 AI 助手。'],
  [/copilot/i, 'Copilot 助手。不自动启动时照常使用。'],
  [/jusched|jucheck|java ?update/i, 'Java 的更新检查。不自动运行时 Java 不会自己更新。'],
  [/itunes ?helper|apple ?mobile ?device|applepush|bonjour/i, 'Apple 设备服务，iPhone 连电脑、iTunes 同步时用。不运行时可能认不出设备。']
];

// When no name is recognised, the maker alone still says something for hardware vendors.
const BY_MAKER: [RegExp, string][] = [
  [/nvidia/i, 'NVIDIA 显卡驱动的组件。不运行时对应的显卡功能可能失效。'],
  [/advanced micro devices/i, 'AMD 驱动的组件。不运行时对应的硬件功能可能失效。'],
  [/^intel\b/i, 'Intel 驱动的组件。不运行时对应的硬件功能可能失效。'],
  [/realtek/i, 'Realtek 声卡或网卡的组件。不运行时对应的硬件功能可能失效。'],
  [/^asus/i, '华硕主板或配件的组件。不运行时对应的功能可能失效。'],
  [/^micro-star|^msi\b/i, '微星主板或配件的组件。不运行时对应的功能可能失效。'],
  [/giga-?byte/i, '技嘉主板或配件的组件。不运行时对应的功能可能失效。'],
  [/^lenovo/i, '联想电脑自带的组件。不运行时对应的功能可能失效。'],
  [/^dell\b/i, '戴尔电脑自带的组件。不运行时对应的功能可能失效。'],
  [/^hp\b|hewlett/i, '惠普电脑自带的组件。不运行时对应的功能可能失效。'],
  [/^acer\b/i, '宏碁电脑自带的组件。不运行时对应的功能可能失效。'],
  [/^huawei|^honor\b/i, '电脑自带的组件。不运行时对应的功能可能失效。'],
  [/^logitech|^corsair|^steelseries|^razer/i, '外设软件的组件。不运行时自定义的按键、灯效可能失效。']
];

/** Names people know, for programs that register under one nobody would recognise. */
const PRODUCTS: [RegExp, string][] = [
  [/^gameviewer/i, 'UU 远程'],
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
    const whole = (n || '').trim().replace(/\.(exe|lnk)$/i, '');
    return [whole, whole.slice(whole.lastIndexOf('\\') + 1)];
  });
  return PRODUCTS.find(([re]) => clean.some((n) => re.test(n)))?.[1];
}

/** Names are tried in the order given; file extensions and surrounding spaces are ignored. */
export function aboutProgram(names: (string | undefined)[], maker?: string): string | undefined {
  const clean = names.map((n) => (n || '').trim().replace(/\.(exe|lnk)$/i, '')).filter(Boolean);
  for (const [re, text] of TABLE) if (clean.some((n) => re.test(n))) return text;
  if (maker) for (const [re, text] of BY_MAKER) if (re.test(maker.trim())) return text;
  return undefined;
}
