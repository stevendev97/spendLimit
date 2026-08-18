import { getStore } from "@netlify/blobs";
import { createHash, randomUUID } from "node:crypto";

const DEFAULT_STATE = { budget: 500, closingDay: 18, months: {} };
const store = getStore({ name: "spendlimit", consistency: "strong" });

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
function normalizeSync(value) { const sync=String(value||"").trim(); return /^[A-Za-z0-9_-]{16,80}$/.test(sync)?sync:null; }
function storageKey(sync) { return `profiles/${createHash("sha256").update(sync).digest("hex")}`; }
function monthKey(date = new Date()) { return `${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,"0")}`; }
function normalizeClosingDay(v) { const n=Math.trunc(Number(v)); return Number.isFinite(n)?Math.min(28,Math.max(1,n)):18; }

async function loadState(sync) {
  const value = await store.get(storageKey(sync), { type:"json", consistency:"strong" });
  if (!value || typeof value !== "object") return structuredClone(DEFAULT_STATE);
  return {
    budget: Number.isFinite(Number(value.budget)) ? Number(value.budget) : 500,
    closingDay: normalizeClosingDay(value.closingDay),
    months: value.months && typeof value.months === "object" ? value.months : {}
  };
}
async function saveState(sync,state){ await store.setJSON(storageKey(sync),state); }
function cleanAmount(value){ const n=Number.parseFloat(String(value??"").replace(/,/g,"").replace(/[^0-9.\-]/g,"")); if(!Number.isFinite(n)||n===0)return NaN; return Math.round(Math.abs(n)*100)/100; }

export default async (req) => {
  const url=new URL(req.url); const method=req.method.toUpperCase(); let body={};
  if(method==="POST"){ try{body=await req.json();}catch{return json({error:"Invalid JSON body"},400);} }
  const sync=normalizeSync(url.searchParams.get("sync")||body.sync); if(!sync)return json({error:"A valid sync code is required"},400);

  // Shortcut-friendly ingestion: a GET request with amount=... writes the Wallet transaction
  // directly to cloud storage, so Shortcuts does not have to open Safari/the PWA.
  if(method==="GET" && url.searchParams.has("amount")){
    body = {
      action: "wallet",
      amount: url.searchParams.get("amount"),
      note: url.searchParams.get("merchant") || url.searchParams.get("name") || "Apple Pay",
      importId: url.searchParams.get("id") || "",
      createdAt: url.searchParams.get("createdAt") || undefined,
      source: "wallet-shortcut"
    };
  } else if(method==="GET") {
    return json({ok:true,state:await loadState(sync)});
  } else if(method!=="POST") {
    return json({error:"Method not allowed"},405);
  }

  const action=String(body.action||""); const state=await loadState(sync);
  if(action==="add" || action==="wallet"){
    const amount=cleanAmount(body.amount); if(!Number.isFinite(amount)||amount<=0)return json({error:"Invalid amount"},400);
    const when=Number.isFinite(Number(body.createdAt))?new Date(Number(body.createdAt)):new Date();
    const month=/^\d{4}-\d{2}$/.test(String(body.month||""))?String(body.month):monthKey(when); if(!Array.isArray(state.months[month]))state.months[month]=[];
    const importId=String(body.importId||"").trim().slice(0,120); if(importId&&state.months[month].some(tx=>tx.importId===importId))return json({ok:true,duplicate:true,state});
    state.months[month].push({id:randomUUID(),importId:importId||undefined,source:String(body.source||"manual").slice(0,30),amount,note:String(body.note||"Purchase").trim().slice(0,80)||"Purchase",createdAt:when.getTime()});
  } else if(action==="delete"){
    const id=String(body.id||""); for(const key of Object.keys(state.months)){ if(Array.isArray(state.months[key]))state.months[key]=state.months[key].filter(tx=>tx.id!==id); }
  } else if(action==="clearMonth"){
    const month=/^\d{4}-\d{2}$/.test(String(body.month||""))?String(body.month):monthKey(); state.months[month]=[];
  } else if(action==="clearCycle"){
    const start=Number(body.start), end=Number(body.end); if(!Number.isFinite(start)||!Number.isFinite(end)||start>end)return json({error:"Invalid cycle range"},400);
    for(const key of Object.keys(state.months)){ if(Array.isArray(state.months[key]))state.months[key]=state.months[key].filter(tx=>Number(tx.createdAt)<start||Number(tx.createdAt)>end); }
  } else if(action==="setBudget"){
    const budget=Number(body.budget); if(!Number.isFinite(budget)||budget<0||budget>100000000)return json({error:"Invalid budget"},400); state.budget=Math.round(budget*100)/100;
  } else if(action==="setClosingDay"){
    const closingDay=Math.trunc(Number(body.closingDay)); if(!Number.isFinite(closingDay)||closingDay<1||closingDay>28)return json({error:"Closing day must be between 1 and 28"},400); state.closingDay=closingDay;
  } else return json({error:"Unknown action"},400);

  await saveState(sync,state); return json({ok:true,state});
};
export const config={path:"/api/spendlimit"};
