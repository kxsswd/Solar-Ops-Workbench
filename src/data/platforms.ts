export interface PlatformDef {
  id: string;
  name: string;
  short: string;
  color: string;
  url: string;
  needsCaptcha: boolean;
  desc: string;
}

export const PV_PLATFORMS: PlatformDef[] = [
  {
    id: "huawei",
    name: "华为智能光伏",
    short: "华为",
    color: "#C7462D",
    url: "https://cn.fusionsolar.huawei.com/",
    needsCaptcha: false,
    desc: "FusionSolar 中国站",
  },
  {
    id: "growatt",
    name: "古瑞瓦特",
    short: "古瑞瓦特",
    color: "#1B7F5B",
    url: "https://server-cn.growatt.com/",
    needsCaptcha: false,
    desc: "OSS / ShineServer",
  },
  {
    id: "isolarcloud",
    name: "阳光云",
    short: "阳光云",
    color: "#E39A26",
    url: "https://web3.isolarcloud.com.cn/",
    needsCaptcha: false,
    desc: "iSolarCloud 中国站",
  },
  {
    id: "ginlong",
    name: "锦浪云",
    short: "锦浪",
    color: "#2D6CB5",
    url: "https://www.ginlongcloud.com/",
    needsCaptcha: false,
    desc: "GinlongCloud 监控",
  },
  {
    id: "goodwe",
    name: "固德威（总）",
    short: "固德威",
    color: "#D9534F",
    url: "https://cn-semsplus.goodwe.com/",
    needsCaptcha: false,
    desc: "SEMS+ 智慧能源",
  },
  {
    id: "hopewind",
    name: "禾望云",
    short: "禾望",
    color: "#8A5A9B",
    url: "https://www.hopewindcloud.com/",
    needsCaptcha: false,
    desc: "HopewindCloud",
  },
  {
    id: "zhihui",
    name: "智慧光伏运营平台",
    short: "智慧光伏",
    color: "#66727C",
    url: "http://183.131.89.230:19009/",
    needsCaptcha: true,
    desc: "需图形验证码登录",
  },
  {
    id: "greenpower",
    name: "华鹰游艇电站网站",
    short: "华鹰",
    color: "#365C8D",
    url: "https://91greenpower.com/",
    needsCaptcha: true,
    desc: "需图形验证码登录",
  },
  {
    id: "we-goodwe",
    name: "固德威 WE 计量平台",
    short: "WE",
    color: "#0F766E",
    url: "https://we.goodwe.com/",
    needsCaptcha: false,
    desc: "电表尖峰平谷底码",
  },
];

export const PLATFORM_NAME_TO_ID: Record<string, string> = {
  WE: "we-goodwe",
  华为: "huawei",
  华鹰: "greenpower",
  古瑞瓦特: "growatt",
  固德威: "goodwe",
  智慧光伏: "zhihui",
  禾望: "hopewind",
  锦浪: "ginlong",
  阳光云: "isolarcloud",
};
