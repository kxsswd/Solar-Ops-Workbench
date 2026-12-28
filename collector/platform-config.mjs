// This module is shared with the Android importer. Keep it free of Node dependencies.
export function validatePlatformConfig(input) {
  const invalid = () => { throw new Error("平台配置无效，请核对入口地址、站点和电表清单"); };
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid();
  const { zhihuiUrl = "", weStations = [], ginlongExclude = [] } = input;
  if (typeof zhihuiUrl !== "string" || !Array.isArray(weStations) || !Array.isArray(ginlongExclude)) invalid();
  let url = "";
  if (zhihuiUrl) {
    let u;
    try { u = new URL(zhihuiUrl); } catch { invalid(); }
    if (!["https:", "http:"].includes(u.protocol) || u.username || u.password || u.search || u.hash) invalid();
    url = u.href;
  }
  function label(value) {
    if (typeof value !== "string" || !value.trim() || value.length > 256) invalid();
    return value.trim();
  }
  function id(value) {
    if (typeof value !== "string" || !/^\d{1,32}$/.test(value)) invalid();
    return value;
  }
  function unique(rows) {
    if (new Set(rows.map(row => row.id)).size !== rows.length) invalid();
    return rows;
  }
  const stations = unique(weStations.map(st => {
    if (!st || !Array.isArray(st.points) || !st.points.length) invalid();
    const points = unique(st.points.map(p => ({
      id: id(p?.id), name: label(p?.name), deviceName: label(p?.deviceName)
    })));
    return { id: id(st.id), name: label(st.name), points };
  }));
  return { zhihuiUrl: url, weStations: stations, ginlongExclude: ginlongExclude.map(label) };
}
