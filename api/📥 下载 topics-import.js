// BCC2 Marketing Radar: secure preview/commit endpoint.
// Upload target: api/topics-import.js
// Accepts JSON rows parsed from Excel by a future browser uploader.
const CATEGORIES = new Set(['热剧','综艺','短剧','游戏','动漫','梗/文化符号','文化事件']);
const STATUS = {'准备期':'upcoming','临近上线':'upcoming','热门中':'hot','持续观察':'monitoring','降温':'cooling','暂停':'monitoring','已归档':'archived'};
const SPLIT = /[；;\n]+/;
const clean = v => String(v ?? '').trim();
const parts = v => [...new Set((Array.isArray(v) ? v : clean(v).split(SPLIT)).map(clean).filter(Boolean))];
const norm = v => clean(v).normalize('NFKC').replace(/\s+/g,'').toLocaleLowerCase();
const date = v => {
  if (!v) return null;
  if (typeof v === 'number') {
    const d = new Date(Date.UTC(1899,11,30) + Math.round(v)*86400000);
    return Number.isFinite(d.valueOf()) ? d.toISOString().slice(0,10) : null;
  }
  const s=clean(v).slice(0,10).replace(/\//g,'-');
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null;
};
function normalize(row) {
  const v = Array.isArray(row) ? row : [row.name,row.category,row.keywords,row.exclude_keywords,row.related_entities,row.urls,row.start_date,row.end_date,row.display_status,row.lookback,row.manual_note,row.enabled];
  const name=clean(v[0]), category=clean(v[1]);
  const keywords=parts(v[2]);
  const errors=[];
  if(!name) errors.push('缺少主题名称');
  if(!CATEGORIES.has(category)) errors.push('赛道分类无效');
  if(!keywords.length) errors.push('缺少搜索关键词');
  const urls=parts(v[5]);
  if(urls.some(u=>!/^https?:\/\//i.test(u))) errors.push('网址必须以 http:// 或 https:// 开头');
  const start=date(v[6]),end=date(v[7]);
  if(v[6] && !start) errors.push('开始日期格式错误');
  if(v[7] && !end) errors.push('结束日期格式错误');
  if(start && end && end<start) errors.push('结束日期早于开始日期');
  const lookback=clean(v[9]);
  const lookback_days=lookback.includes('7')?7:lookback.includes('3')?3:0;
  const display_status=clean(v[8])||'持续观察';
  const status=STATUS[display_status]||'monitoring';
  return {errors, topic:{name,normalized_name:norm(name),category,origin:'manual',status,display_status,keywords,exclude_keywords:parts(v[3]),related_entities:parts(v[4]),urls,start_date:start,end_date:end,manual_note:clean(v[10]),lookback_days,is_enabled:clean(v[11])!=='否' && display_status!=='暂停',baseline_at:new Date(Date.now()-lookback_days*86400000).toISOString()}};
}
function authorized(req) {
  const configured=process.env.RADAR_IMPORT_TOKEN;
  const supplied=req.headers['x-radar-import-token'];
  if(!configured || typeof supplied!=='string') return false;
  const a=new TextEncoder().encode(configured),b=new TextEncoder().encode(supplied);
  if(a.length!==b.length) return false;
  let diff=0; for(let i=0;i<a.length;i++) diff|=a[i]^b[i];
  return diff===0;
}
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST') return res.status(405).json({error:'仅支持 POST'});
  if(!authorized(req)) return res.status(401).json({error:'未授权，请检查管理员导入口令'});
  const {rows,mode='preview'}=req.body||{};
  if(!Array.isArray(rows)||rows.length>300) return res.status(400).json({error:'rows 必须为数组，单次最多300行'});
  if(!['preview','commit'].includes(mode)) return res.status(400).json({error:'无效模式'});
  const parsed=rows.map((r,i)=>({excelRow:i+5,...normalize(r)})).filter(x=>x.topic.name||x.errors.length);
  const seen=new Map();
  for(const x of parsed){const k=x.topic.normalized_name;if(k&&seen.has(k)) x.errors.push(`本次文件重复主题（首次在第${seen.get(k)}行）`);else if(k) seen.set(k,x.excelRow);}
  const invalid=parsed.filter(x=>x.errors.length);
  const report={total:parsed.length,valid:parsed.length-invalid.length,invalid:invalid.length,issues:invalid.map(x=>({row:x.excelRow,name:x.topic.name,errors:x.errors}))};
  if(mode==='preview') return res.status(200).json({mode,report});
  if(invalid.length) return res.status(422).json({error:'存在错误，禁止部分导入',report});
  const base=process.env.SUPABASE_URL,key=process.env.SUPABASE_SECRET_KEY;
  if(!base||!key) return res.status(500).json({error:'服务端 Supabase 配置缺失'});
  try {
    const headers={apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json'};
    // Preserve existing topic identity and history: only insert missing topics.
    const existingRes=await fetch(`${base}/rest/v1/topics?select=normalized_name&limit=1000`,{headers,signal:AbortSignal.timeout(15000)});
    if(!existingRes.ok) throw new Error(`读取已有主题失败 ${existingRes.status}`);
    const existing=new Set((await existingRes.json()).map(x=>x.normalized_name));
    const additions=parsed.map(x=>x.topic).filter(t=>!existing.has(t.normalized_name));
    if(additions.length){
      const r=await fetch(`${base}/rest/v1/topics?on_conflict=normalized_name`,{method:'POST',headers:{...headers,Prefer:'resolution=ignore-duplicates,return=minimal'},body:JSON.stringify(additions),signal:AbortSignal.timeout(20000)});
      if(!r.ok) throw new Error(`写入失败 ${r.status}: ${(await r.text()).slice(0,300)}`);
    }
    return res.status(200).json({mode,report,inserted:additions.length,existingSkipped:parsed.length-additions.length});
  }catch(e){return res.status(500).json({error:e.message||'导入失败'});}
}
