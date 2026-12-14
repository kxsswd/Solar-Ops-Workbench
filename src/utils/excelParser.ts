import * as XLSX from "xlsx";
import { DEFAULT_DOCS_META } from "../data/defaultDocsMeta";
import { PLATFORM_NAME_TO_ID, PV_PLATFORMS } from "../data/platforms";
import { DocMeta, LedgerBundle, PaymentItem, StationRow } from "../types/solar";

function str(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, "0");
    const d = String(v.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(v).trim();
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function sheetToRows(wb: XLSX.WorkBook, sheetName: string): unknown[][] {
  const ws = wb.Sheets[sheetName];
  if (!ws) return [];
  return XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" });
}

/**
 * 100% 兼容原 build-workbench-ledger.py 的 6 张标准台账工作表：
 * 01 电站主表 / 02 资料齐备 / 03 资料明细 / 04 设备信息 / 05 合同台账 / 06 监控接入
 */
export async function parseLedgerExcel(file: File, existingPayments: PaymentItem[] = []): Promise<LedgerBundle> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array", cellDates: true });

  const sheet1 = sheetToRows(wb, "01 电站主表");
  if (sheet1.length < 2) {
    throw new Error("未找到「01 电站主表」或表格内容为空，请使用标准台账模板");
  }

  const head1 = sheet1[0].map(str);
  const colIdx = (head: string[], name: string) => head.findIndex((h) => h === name);
  const stationsMap = new Map<string, StationRow>();

  for (let r = 1; r < sheet1.length; r++) {
    const row = sheet1[r];
    if (!row || !row.length) continue;
    const sid = str(row[0]);
    if (!sid.startsWith("ZD-")) continue;
    const get = (k: string) => {
      const idx = colIdx(head1, k);
      return idx >= 0 ? row[idx] : "";
    };
    stationsMap.set(sid, {
      id: sid,
      short: str(get("电站简称")) || sid,
      full: str(get("电站全称")) || str(get("电站简称")) || sid,
      projectCompany: str(get("项目公司")),
      owner: str(get("业主/用电方")),
      capMwp: num(get("装机容量(MWp)")),
      prov: str(get("省份")),
      city: str(get("城市")),
      district: str(get("区县")),
      address: str(get("详细地址")),
      grid: str(get("并网日期")),
      volt: str(get("并网电压")),
      mode: str(get("消纳方式")),
      roof: str(get("屋面类型")),
      modules: str(get("组件配置")),
      invertersText: str(get("逆变器配置")),
      transformer: str(get("变压器规格")),
      cable: str(get("电缆型号")),
      ops: str(get("运维负责人")),
      phone: str(get("联系电话")),
      note: str(get("备注")),
      monitorText: str(get("监控平台")),
      docs: {},
      equipment: [],
      contracts: [],
      platforms: [],
      status: "unmonitored",
      powerKw: 0,
      todayKwh: 0,
      alarmCount: 0,
      platCapKwp: num(get("装机容量(MWp)")) * 1000,
      inverters: [],
      offlineDevices: 0,
      totalDevices: 0,
      alarms: [],
    });
  }

  // 02 资料齐备 & 03 资料明细
  let docsMeta: DocMeta[] = DEFAULT_DOCS_META.map((d) => ({ ...d }));
  const sheet2 = sheetToRows(wb, "02 资料齐备");
  if (sheet2.length >= 2) {
    const head2 = sheet2[0].map(str);
    const docCols: Array<{ idx: number; code: string; name: string }> = [];
    head2.forEach((h, idx) => {
      const m = h.match(/^(D\d{2})\s+(.+)$/);
      if (m) docCols.push({ idx, code: m[1], name: m[2].trim() });
    });

    if (docCols.length > 0) {
      const coreCodes = new Set<string>();
      const sheet3 = sheetToRows(wb, "03 资料明细");
      for (let r = 1; r < sheet3.length; r++) {
        const row = sheet3[r];
        if (!row || !row[2]) continue;
        if (["必填", "必备", "是"].includes(str(row[4]))) coreCodes.add(str(row[2]));
      }
      docsMeta = docCols.map((c) => ({
        code: c.code,
        name: c.name,
        core: coreCodes.size ? coreCodes.has(c.code) : DEFAULT_DOCS_META.some((d) => d.code === c.code && d.core),
      }));

      for (let r = 1; r < sheet2.length; r++) {
        const row = sheet2[r];
        const sid = str(row?.[0]);
        const st = stationsMap.get(sid);
        if (!st) continue;
        for (const c of docCols) {
          const val = str(row[c.idx]);
          st.docs[c.code] = val === "是" ? "ok" : val === "不适用" ? "na" : "no";
        }
      }
    }
  }

  // 04 设备信息
  const sheet4 = sheetToRows(wb, "04 设备信息");
  if (sheet4.length >= 2) {
    const head4 = sheet4[0].map(str);
    for (let r = 1; r < sheet4.length; r++) {
      const row = sheet4[r];
      const st = stationsMap.get(str(row?.[0]));
      if (!st) continue;
      const get = (k: string) => {
        const idx = colIdx(head4, k);
        return idx >= 0 ? str(row[idx]) : "";
      };
      st.equipment.push({
        cat: get("设备类别"),
        brand: get("品牌"),
        model: get("型号/规格"),
        qty: get("数量"),
        unit: get("单位"),
        location: get("安装位置"),
        note: get("备注"),
      });
    }
  }

  // 05 合同台账
  const sheet5 = sheetToRows(wb, "05 合同台账");
  if (sheet5.length >= 2) {
    const head5 = sheet5[0].map(str);
    for (let r = 1; r < sheet5.length; r++) {
      const row = sheet5[r];
      const st = stationsMap.get(str(row?.[0]));
      if (!st) continue;
      const get = (k: string) => {
        const idx = colIdx(head5, k);
        return idx >= 0 ? str(row[idx]) : "";
      };
      st.contracts.push({
        type: get("合同类型"),
        name: get("合同名称"),
        partyA: get("甲方"),
        partyB: get("乙方"),
        number: get("合同编号"),
        sign: get("签订日期"),
        end: get("到期日期"),
        amount: get("合同金额(元)"),
        path: get("存放路径"),
        note: get("备注"),
      });
    }
  }

  // 06 监控接入
  const sheet6 = sheetToRows(wb, "06 监控接入");
  if (sheet6.length >= 2) {
    const head6 = sheet6[0].map(str);
    for (let r = 1; r < sheet6.length; r++) {
      const row = sheet6[r];
      const st = stationsMap.get(str(row?.[0]));
      if (!st) continue;
      const get = (k: string) => {
        const idx = colIdx(head6, k);
        return idx >= 0 ? row[idx] : "";
      };
      const pname = str(get("监控平台"));
      const pid = PLATFORM_NAME_TO_ID[pname] || "";
      if (!pid) continue;
      const pdef = PV_PLATFORMS.find((p) => p.id === pid);
      st.platforms.push({
        id: pid,
        short: pdef?.short || pname,
        color: pdef?.color || "#64748b",
        platName: str(get("平台电站名称")) || st.short,
        status: "normal",
        alarms: intOrZero(get("告警数")),
        mode: "cache",
      });
      st.status = "normal";
    }
  }

  const stations = Array.from(stationsMap.values()).sort((a, b) => a.id.localeCompare(b.id));
  if (!stations.length) {
    throw new Error("未解析到任何以 ZD- 开头的电站编码行");
  }

  return {
    generatedAt: new Date().toISOString(),
    docsMeta,
    stations,
    payments: existingPayments,
  };
}

function intOrZero(v: unknown): number {
  const n = parseInt(String(v || "0"), 10);
  return Number.isFinite(n) ? n : 0;
}

export function downloadLedgerTemplate(): void {
  const wb = XLSX.utils.book_new();
  const s1 = XLSX.utils.aoa_to_sheet([
    [
      "电站编码", "电站简称", "电站全称", "项目公司", "业主/用电方", "装机容量(MWp)",
      "省份", "城市", "区县", "详细地址", "并网日期", "并网电压", "消纳方式", "屋面类型",
      "组件配置", "逆变器配置", "变压器规格", "电缆型号", "运维负责人", "联系电话", "监控平台", "备注",
    ],
    [
      "ZD-001", "示例光伏站", "示例工业园1.2MWp分布式光伏项目", "示例新能源有限公司", "示例制造厂", 1.2,
      "浙江", "绍兴", "柯桥区", "示例工业园区88号", "2024-06-30", "10kV", "自发自用", "彩钢瓦",
      "2180片 550Wp", "华为 10×110kW", "1250kVA", "PV1-F 4mm²", "张工", "13800000000", "华为", "",
    ],
  ]);
  const s2Header = ["电站编码", "电站简称", ...DEFAULT_DOCS_META.map((d) => `${d.code} ${d.name}`)];
  const s2 = XLSX.utils.aoa_to_sheet([s2Header, ["ZD-001", "示例光伏站", ...DEFAULT_DOCS_META.map((d) => (d.core ? "是" : "否"))]]);
  const s3 = XLSX.utils.aoa_to_sheet([
    ["序号", "阶段", "资料编码", "资料名称", "是否必需"],
    ...DEFAULT_DOCS_META.map((d, i) => [i + 1, d.core ? "核心必备" : "补充资料", d.code, d.name, d.core ? "必填" : "选填"]),
  ]);
  const s4 = XLSX.utils.aoa_to_sheet([
    ["电站编码", "设备类别", "品牌", "型号/规格", "数量", "单位", "安装位置", "备注"],
    ["ZD-001", "逆变器", "华为", "SUN2000-110KTL", "10", "台", "配电房外墙", ""],
  ]);
  const s5 = XLSX.utils.aoa_to_sheet([
    ["电站编码", "合同类型", "合同名称", "甲方", "乙方", "合同编号", "签订日期", "到期日期", "合同金额(元)", "存放路径", "备注"],
    ["ZD-001", "EMC合同", "屋顶分布式光伏能源管理协议", "示例制造厂", "示例新能源有限公司", "EMC-2024-01", "2024-01-15", "2049-01-14", "", "", ""],
  ]);
  const s6 = XLSX.utils.aoa_to_sheet([
    ["电站编码", "监控平台", "平台电站名称", "平台容量kWp", "台账容量MWp", "容量差kWp", "运行状态", "当前功率kW", "当日发电kWh", "告警数", "备注"],
    ["ZD-001", "华为", "示例工业园光伏站", 1200, 1.2, 0, "正常", 0, 0, 0, ""],
  ]);

  XLSX.utils.book_append_sheet(wb, s1, "01 电站主表");
  XLSX.utils.book_append_sheet(wb, s2, "02 资料齐备");
  XLSX.utils.book_append_sheet(wb, s3, "03 资料明细");
  XLSX.utils.book_append_sheet(wb, s4, "04 设备信息");
  XLSX.utils.book_append_sheet(wb, s5, "05 合同台账");
  XLSX.utils.book_append_sheet(wb, s6, "06 监控接入");
  XLSX.writeFile(wb, "光伏电站台账标准模板.xlsx");
}
