/**
 * Android 原生 WebView 内置直采提取脚本（通过 NativeAndroidCollector 在已登录会话中执行）
 * 每个脚本在对应光伏平台域名内执行 fetch，复用该域的真实 Cookie 与 localStorage，
 * 将统一格式的平台快照 JSON 回调给 window.AndroidExtractCallback.onResult(platformId, json)。
 */
export function buildAndroidExtractorJs(platformId: string): string {
  const cb = (pid: string, body: string) => `
    (async function(){
      try {
        ${body}
      } catch (e) {
        window.AndroidExtractCallback && window.AndroidExtractCallback.onError(${JSON.stringify(pid)}, String(e && e.message || e));
      }
    })();
  `;

  if (platformId === "growatt") {
    return cb(
      "growatt",
      `
      var res = await fetch('/selectPlant/getPlantList', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: 'currPage=1&pageSize=50',
        credentials: 'include'
      });
      var data = await res.json();
      if (!data || !Array.isArray(data.datas)) throw new Error('尚未登录或电站列表为空，请先完成登录');
      var stations = data.datas.map(function(d){
        return {
          name: d.plantName || '古瑞瓦特电站',
          status: (Number(d.onlineNum) || 0) > 0 ? 'normal' : 'offline',
          capacityKwp: Number(d.nominalPower) || 0,
          powerKw: Number(d.currentPac) || 0,
          todayKwh: Number(d.eToday) || 0,
          alarmCount: 0,
          devices: [],
          alarms: []
        };
      });
      window.AndroidExtractCallback.onResult('growatt', JSON.stringify({
        id: 'growatt', name: '古瑞瓦特', short: '古瑞瓦特', fetchStatus: 'live',
        lastUpdated: new Date().toISOString(), stations: stations
      }));
      `
    );
  }

  if (platformId === "goodwe") {
    return cb(
      "goodwe",
      `
      var tokenKeys = ['sp_token', 'token', 'access_token', 'Authorization', 'sems_token'];
      var token = '';
      for (var k = 0; k < tokenKeys.length; k++) {
        var v = localStorage.getItem(tokenKeys[k]) || sessionStorage.getItem(tokenKeys[k]);
        if (v && v !== 'null' && v !== 'undefined') { token = String(v).replace(/^"|"$/g, ''); break; }
      }
      if (!token) throw new Error('未检测到固德威登录态，请先在页面完成登录');
      var res = await fetch('/web/sems/sems-plant/api/portal/stations/page', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', token: token, currentlang: 'zh-CN' },
        body: JSON.stringify({ current: 1, size: 100 }),
        credentials: 'include'
      });
      var json = await res.json();
      var list = (json && json.data && json.data.dataList) || [];
      if (!list.length) throw new Error('未获取到固德威电站列表');
      var stations = list.map(function(item){
        return {
          name: item.name,
          stationId: item.id,
          status: item.status === 1 ? 'normal' : item.status === 3 ? 'offline' : 'warning',
          capacityKwp: Number(item.pvInstallP || item.installedPower || 0),
          powerKw: Number(item.pSystem || 0),
          todayKwh: Number(item.productionToday || 0),
          alarmCount: 0,
          devices: [],
          alarms: []
        };
      });
      window.AndroidExtractCallback.onResult('goodwe', JSON.stringify({
        id: 'goodwe', name: '固德威（总）', short: '固德威', fetchStatus: 'live',
        lastUpdated: new Date().toISOString(), stations: stations
      }));
      `
    );
  }

  if (platformId === "we-goodwe") {
    return cb(
      "we-goodwe",
      `
      var defs = [
        {
          id: '180666294906710016',
          name: '重庆红旗杰勋车轮639.74KW分布式光伏场站',
          points: [
            { name: '总关口监测点', deviceName: '红旗关口红外', id: '1809141330178342912' },
            { name: '并网1监测点', deviceName: '红旗1并网远红外', id: '1806663802809352192' },
            { name: '并网2监测点', deviceName: '红旗2并网远红外', id: '1806663861873541120' }
          ]
        },
        {
          id: '181533891088101376',
          name: '常州鼎智智能控制科技1.48MW分布式光伏场站',
          points: [
            { name: '总关口监测点', deviceName: '鼎智关口红外', id: '1815340576028098560' },
            { name: '并网1监测点', deviceName: '鼎智1并网红外', id: '1815340601151979520' },
            { name: '并网2监测点', deviceName: '鼎智2并网红外', id: '1815340641933197312' }
          ]
        }
      ];
      var stations = [];
      for (var i = 0; i < defs.length; i++) {
        var st = defs[i];
        var pts = [];
        for (var j = 0; j < st.points.length; j++) {
          var pt = st.points[j];
          var r = await fetch('/api/run-sentinel/terminal_collector/dataCollector/' + pt.id + '/running_data', { credentials: 'include' });
          if (!r.ok) throw new Error('请先登录 WE 平台并进入后台管理页再点击抓取');
          var jdata = await r.json();
          var map = {};
          ((jdata && jdata.data && jdata.data.t0LastPackageUnifiedMetricResps) || []).forEach(function(m){ map[m.tag] = m.value; });
          pts.push({
            name: pt.name,
            deviceName: pt.deviceName,
            values: {
              upTotal: map.oe ?? null, upSharp: map.oeSharp ?? null, upPeak: map.oePeak ?? null, upFlat: map.oeFlat ?? null, upValley: map.oeValley ?? null,
              downTotal: map.oep ?? null, downSharp: map.oepSharp ?? null, downPeak: map.oepPeak ?? null, downFlat: map.oepFlat ?? null, downValley: map.oepValley ?? null
            }
          });
        }
        stations.push({ id: st.id, name: st.name, points: pts });
      }
      window.AndroidExtractCallback.onResult('we-goodwe', JSON.stringify({
        name: '固德威 WE 平台', short: 'WE', fetchStatus: 'live',
        lastUpdated: new Date().toISOString(), stations: stations
      }));
      `
    );
  }

  // 华为 / 阳光云 / 锦浪 / 禾望 / 智慧光伏 / 华鹰：通用表格与接口智能提取
  return cb(
    platformId,
    `
    var stations = [];
    // 1. 华为 FusionSolar 尝试直调电站列表接口
    if (${JSON.stringify(platformId)} === 'huawei') {
      try {
        var hr = await fetch('/rest/pvms/web/station/v1/station/station-list', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ curPage: 1, pageSize: 50, gridConnectedTime: '', queryTime: Date.now(), timeZone: 8, sortId: 'createTime', sortDir: 'DESC', locale: 'zh_CN' }),
          credentials: 'include'
        });
        var hj = await hr.json();
        var list = (hj && hj.data && hj.data.list) || [];
        list.forEach(function(s){
          stations.push({
            name: s.stationName || s.name || '华为电站',
            status: s.stationLinkStatus === 1 ? 'offline' : s.stationLinkStatus === 2 ? 'warning' : 'normal',
            capacityKwp: Number(s.installedCapacity || 0),
            powerKw: Number(s.currentPower || 0),
            todayKwh: Number(s.dailyEnergy || 0),
            alarmCount: Number(s.alarmCount || 0),
            devices: [],
            alarms: []
          });
        });
      } catch (e) {}
    }

    // 2. 若未通过专属 API 获取，则从当前已打开的电站列表页表格智能提取
    if (!stations.length) {
      var rows = Array.from(document.querySelectorAll('table tbody tr, .el-table__body tbody tr, .ant-table-tbody tr'));
      rows.forEach(function(tr){
        var cells = Array.from(tr.querySelectorAll('td')).map(function(td){ return (td.innerText || '').replace(/\\s+/g, ' ').trim(); }).filter(Boolean);
        if (cells.length >= 2) {
          var name = cells.find(function(c){ return c.length >= 3 && !/^[0-9.%:\\/-]+$/.test(c); }) || cells[0];
          var joined = cells.join(' ');
          var pMatch = joined.match(/([0-9]+\\.?[0-9]*)\\s*(kW|MW)/i);
          var eMatch = joined.match(/([0-9]+\\.?[0-9]*)\\s*(kWh|MWh)/i);
          var powerKw = pMatch ? (Number(pMatch[1]) * (pMatch[2].toLowerCase() === 'mw' ? 1000 : 1)) : 0;
          var todayKwh = eMatch ? (Number(eMatch[1]) * (eMatch[2].toLowerCase() === 'mwh' ? 1000 : 1)) : 0;
          var st = /离线|断连/.test(joined) ? 'offline' : /告警|故障|异常/.test(joined) ? 'warning' : 'normal';
          if (name && !stations.some(function(x){ return x.name === name; })) {
            stations.push({ name: name, status: st, capacityKwp: 0, powerKw: powerKw, todayKwh: todayKwh, alarmCount: st === 'warning' ? 1 : 0, devices: [], alarms: [] });
          }
        }
      });
    }

    if (!stations.length) {
      throw new Error('未在当前页面识别到电站列表，请先完成登录并进入电站监控列表页后再点「一键抓取」');
    }

    window.AndroidExtractCallback.onResult(${JSON.stringify(platformId)}, JSON.stringify({
      id: ${JSON.stringify(platformId)},
      fetchStatus: 'live',
      lastUpdated: new Date().toISOString(),
      stations: stations
    }));
    `
  );
}
