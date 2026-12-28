export interface FaultDiagnosis {
  title: string;
  summary: string;
  causes: string[];
  solutions: string[];
}

interface DiagnosisRule {
  pattern: RegExp;
  title: string;
  summary: string;
  causes: string[];
  solutions: string[];
}

const RULES: DiagnosisRule[] = [
  {
    pattern: /过压|电压高|over\s*volt|grid\s*high|电网电压超上限/i,
    title: "电网电压偏高 / 过压保护",
    summary: "交流并网点电压超过逆变器保护阈值，设备已触发过压告警或脱网保护。",
    causes: [
      "厂区午间用电负荷低、光伏反送功率大，导致末端并网点电压抬升",
      "交流并网电缆线径偏小或线路过长，产生过大压降/抬升",
      "变压器分接头档位偏高或配电室无功补偿电容过补",
    ],
    solutions: [
      "现场用万用表实测并网柜三相线电压与相电压，确认是否超过 420V/242V",
      "检查变压器分接头档位及无功补偿柜投切状态，必要时调低一档",
      "核查交流并网端子是否松动发热，必要时在平台适当调整电网过压保护定值（需符合国标）",
    ],
  },
  {
    pattern: /欠压|电压低|under\s*volt|grid\s*low|无市电|失电|断电/i,
    title: "电网欠压 / 并网失电",
    summary: "交流侧未检测到正常电网电压或电压低于并网下限，逆变器无法并网发电。",
    causes: [
      "并网断路器、防孤岛开关或交流熔断器跳闸/断开",
      "厂区停电检修或上级配电柜失电",
      "交流采样端子虚接或某一相缺相",
    ],
    solutions: [
      "检查光伏并网柜断路器、防孤岛保护装置是否跳闸，核查跳闸原因后再尝试合闸",
      "确认业主厂区电网是否正常供电，测量三相交流电压是否平衡",
      "紧固逆变器交流输出端子及并网柜接线排",
    ],
  },
  {
    pattern: /孤岛|island|频率|over\s*freq|under\s*freq|过频|欠频/i,
    title: "电网频率异常 / 防孤岛保护",
    summary: "电网频率超出允许范围或触发防孤岛保护动作，逆变器自动停机脱网。",
    causes: [
      "上级电网瞬间波动、切换电源或柴油发电机切换引起频率偏移",
      "防孤岛保护装置误动作或交流接触器粘连/失电",
    ],
    solutions: [
      "确认主电网是否恢复稳定，观察 3–5 分钟看逆变器是否自动重连并网",
      "检查防孤岛保护装置面板告警记录，必要时现场复位",
    ],
  },
  {
    pattern: /绝缘|iso|isolation|接地/i,
    title: "直流侧绝缘阻抗偏低",
    summary: "光伏组串对地绝缘阻值低于安全阈值，逆变器为防触电与起火触发停机告警。",
    causes: [
      "雨雪潮湿天气导致屋面 MC4 接头进水、直流线缆破皮磨破",
      "组件边框接地不良、汇流箱或直流端子受潮积水",
      "屋面支架边缘割伤直流电缆外皮",
    ],
    solutions: [
      "待天气转晴后逐路断开直流组串开关，分段定位绝缘偏低的故障支路",
      "使用绝缘电阻表（兆欧表）测量故障支路正/负极对地绝缘电阻（正常应 > 1 MΩ）",
      "重点排查屋面低洼处 MC4 接头、穿管弯头及压块处电缆破损，重新制作防水接头",
    ],
  },
  {
    pattern: /漏电|rcd|residual|gfci/i,
    title: "剩余电流（漏电流）超限",
    summary: "逆变器检测到直流或交流回路对地漏电流超过保护门限，触发安全保护。",
    causes: [
      "组件表面大面积结露、雨水渗入接线盒导致对地寄生电容增大",
      "直流电缆破皮接触彩钢瓦屋面或桥架导致轻微接地漏电",
    ],
    solutions: [
      "分段拉合组串直流开关，排查漏电流突增的对应支路",
      "检查桥架、穿线管及组件接线盒是否进水或破损，干燥并更换受损线缆",
    ],
  },
  {
    pattern: /直流|组串|pv|mppt|支路|电流为0|开路/i,
    title: "直流输入 / 组串发电异常",
    summary: "部分光伏组串电压或电流异常偏低/为零，影响该台逆变器正常出力。",
    causes: [
      "组串直流熔丝熔断、MC4 接头烧毁或接触不良",
      "局部组件严重遮挡、热斑、积灰或单块组件损坏开路",
      "直流输入开关未合到位或极性反接",
    ],
    solutions: [
      "核对逆变器各路 MPPT 电压电流，定位电流偏低或为 0 的具体组串编号",
      "现场检查对应支路直流端子、熔断器及屋面 MC4 接头有无发热烧蚀",
      "使用钳形表复测支路开路电压与工作电流，清理遮挡物并更换故障组件/接头",
    ],
  },
  {
    pattern: /过温|温度|over\s*temp|风扇|fan|散热/i,
    title: "逆变器过温降额 / 散热异常",
    summary: "逆变器机内或散热器温度过高，已触发降载运行或过温保护停机。",
    causes: [
      "散热风道积灰堵塞、柳絮/油污糊住防尘网或冷却风扇卡滞停转",
      "逆变器安装空间密闭、阳光直射或周边环境温度过高",
    ],
    solutions: [
      "清理逆变器进出风口防尘网及散热片积灰，检查所有风扇转动是否顺畅无异响",
      "确认逆变器上方与两侧散热间距充足，露天直晒环境建议加装遮阳棚",
    ],
  },
  {
    pattern: /离线|断连|通讯|通信|掉线|offline|未连接/i,
    title: "设备通讯离线 / 数据中断",
    summary: "监控平台未能收到设备最新心跳数据，设备可能仅通讯中断，也可能已停机断电。",
    causes: [
      "数采器（棒/盒）4G 流量卡欠费停机、信号弱或 Wi-Fi/网线断开",
      "RS485 通讯线松动、端子氧化或逆变器夜间直流失电休眠",
      "交流并网开关跳闸导致逆变器及数采器同时失电",
    ],
    solutions: [
      "先核查同一电站其他设备是否同步离线：若整站离线，重点排查数采器供电、4G 流量卡与路由器网络",
      "若仅单台离线，检查该台逆变器屏幕指示灯是否亮起、交直流开关是否合闸，并紧固 RS485 通讯接头",
      "现场重启数据采集器后观察 5 分钟，确认平台心跳是否恢复",
    ],
  },
  {
    pattern: /待机|休眠|夜间|无功率|无出力|等待|standby/i,
    title: "设备在线待机（当前无发电出力）",
    summary: "逆变器通讯在线且无故障告警，当前处于待机等待状态，暂未向电网输出功率。",
    causes: [
      "清晨、傍晚、阴雨天或光照强度不足，直流电压未达到启动并网阈值",
      "设备刚完成并网自检，正处于 30–60 秒并网倒计时等待阶段",
      "逆变器处于远程关机或零功率防逆流限电状态",
    ],
    solutions: [
      "若为早晚或阴雨弱光时段属正常现象，无需现场干预",
      "若在晴天正午仍长期 0 kW 待机，请检查直流开关是否合闸、防逆流电表通讯是否正常及是否被下发远程停机/限功率指令",
    ],
  },
];

export function diagnoseDeviceOrStation(
  status: "offline" | "warning" | "standby" | "normal" | "unmonitored" | "unknown",
  rawText?: string,
  extra?: { powerKw?: number; tempC?: number | null; alarmCount?: number; offlineDevices?: number }
): FaultDiagnosis {
  if (status === "unknown") return {
    title: "数据缺失", summary: "平台没有返回可用的功率和运行状态",
    causes: ["设备列表或测量字段未返回"], solutions: ["重新采集并与平台设备页核对"],
  };
  const text = String(rawText || "").trim();

  // 1. 优先按平台真实告警/状态关键词精准命中规则库
  for (const rule of RULES) {
    if (rule.pattern.test(text)) {
      return {
        title: rule.title,
        summary: text && text !== "告警" && text !== "运行告警" ? `${rule.summary}（平台原始上报：${text}）` : rule.summary,
        causes: rule.causes,
        solutions: rule.solutions,
      };
    }
  }

  // 2. 按四态兜底生成详细且可执行的诊断说明（杜绝只写“告警”二字）
  if (status === "offline") {
    const base = RULES.find((r) => r.pattern.test("离线"))!;
    return {
      title: base.title,
      summary:
        extra?.offlineDevices && extra.offlineDevices > 0
          ? `检测到 ${extra.offlineDevices} 台逆变器通讯中断/离线，当前无法回传发电遥测数据。`
          : base.summary,
      causes: base.causes,
      solutions: base.solutions,
    };
  }

  if (status === "warning") {
    const tempNote =
      extra?.tempC != null && extra.tempC >= 65
        ? `（当前机内温度偏高：${extra.tempC}℃）`
        : "";
    const countNote =
      extra?.alarmCount && extra.alarmCount > 0 ? `平台当前上报 ${extra.alarmCount} 项活动告警` : "监控平台标记设备/电站处于异常告警状态";
    return {
      title: text && text !== "告警" && text !== "运行告警" ? `运行告警：${text}` : "逆变器/电站运行异常告警",
      summary: `${countNote}${tempNote}，建议结合现场交直流开关、电网电压及组串电流进行核查。`,
      causes: [
        "电网侧电压/频率短时波动或并网保护动作",
        "局部光伏组串接触不良、熔丝熔断或直流绝缘阻抗偏低",
        "部分逆变器存在通讯掉线、过温降额或平台未展开的次级告警码",
      ],
      solutions: [
        "先点开该电站的「逆变器」列表，定位功率明显偏低（或为 0 kW）及标红/标黄的具体机台",
        "登录对应监控平台查看该机台完整故障码，核对电网电压、直流输入电压与绝缘阻值",
        "现场核查交直流断路器状态与逆变器面板红灯报错，处理后观察出力是否恢复正常",
      ],
    };
  }

  if (status === "standby") {
    const base = RULES.find((r) => r.pattern.test("待机"))!;
    return {
      title: base.title,
      summary: base.summary,
      causes: base.causes,
      solutions: base.solutions,
    };
  }

  if (status === "normal") {
    return {
      title: "并网正常运行",
      summary:
        extra?.powerKw != null && extra.powerKw > 0
          ? `设备在线并网发电正常，当前输出功率 ${extra.powerKw.toFixed(1)} kW，无活动故障告警。`
          : "设备在线运行正常，无活动故障告警。",
      causes: ["交直流回路、电网同步及通讯链路均处于正常状态"],
      solutions: ["保持常规周期巡检与组件表面清洁即可"],
    };
  }

  return {
    title: "未接入监控平台",
    summary: "该台账电站当前未关联实时监控平台数据。",
    causes: ["该电站尚未在「账号与本地设置」中配置对应监控平台账号，或站名尚未匹配"],
    solutions: ["核对监控平台账号配置后执行一次「一键本地直采」"],
  };
}
