import { ChangeEvent, useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";

import { api } from "../../api/client";
import { usePageHeader } from "../../components/layout/HeaderContext";
import { useCompanies } from "../../queries/companies";
import { useMe } from "../../queries/me";
import { useResellers } from "../../queries/resellers";
import { useSites, useSystems } from "../../queries/systems";

type Equipment = { id:string; tag:string; type:string; page:number; evidence:string; rating_amps:number|null; voltage:number|null; rating_kw:number|null; rating_kva:number|null; include:boolean };
type Connection = { id:string; source:string; target:string; line:"emergency"|"normal"|"shared"; include:boolean };
type Extraction = { filename:string; pages:number; equipment:Equipment[]; connections:Connection[]; warnings:string[]; method:string; reference_system_id?:string };
const EQUIPMENT_TYPES = ["utility","generator","ats","breaker","transformer","container","panel","ups","meter","equipment"];
const importErrorMessage = (error: unknown) => {
  const axiosError = error as AxiosError<{detail?:string}>;
  if (axiosError.response?.data?.detail) return axiosError.response.data.detail;
  if (axiosError.response?.status === 404) return "The PDF import service is not available on the running backend. Rebuild and restart the backend, then try again.";
  if (axiosError.code === "ECONNABORTED") return "PDF extraction took too long. Try a smaller PDF or restart the backend.";
  return axiosError.message || "The PDF could not be extracted.";
};

export function OneLinePdfImport() {
  usePageHeader("One-Line PDF Import", []);
  const navigate = useNavigate(), qc = useQueryClient();
  const { data: me, isPending } = useMe(true);
  const [file, setFile] = useState<File|null>(null), [pdfUrl, setPdfUrl] = useState("");
  const [result, setResult] = useState<Extraction|null>(null);
  const [resellerId,setResellerId]=useState(""), [companyId,setCompanyId]=useState(""), [siteId,setSiteId]=useState(""), [systemId,setSystemId]=useState("");
  const resellers=(useResellers().data||[]).filter(x=>x.status!=="archived");
  const companies=(useCompanies(resellerId||undefined).data||[]).filter(x=>x.status!=="archived");
  const sites=(useSites(companyId||undefined,{enabled:!!companyId}).data||[]).filter(x=>x.status!=="archived");
  const systems=(useSystems(companyId||undefined,siteId||undefined,false,!!siteId).data||[]).filter(x=>!x.archived);
  useEffect(()=>()=>{if(pdfUrl)URL.revokeObjectURL(pdfUrl)},[pdfUrl]);
  const extract=useMutation({mutationFn:async(f:File)=>{const body=new FormData();body.append("file",f);return(await api.post<Extraction>("/api/one-line-imports/extract",body,{timeout:60_000})).data},onSuccess:setResult});
  const commit=useMutation({mutationFn:async()=> (await api.post("/api/one-line-imports/commit",{system_id:systemId,equipment:result?.equipment||[],connections:result?.connections||[],replace_existing:false,reference_system_id:result?.reference_system_id||null},{timeout:60_000})).data,onSuccess:async()=>{await Promise.all([qc.invalidateQueries({queryKey:["monitored-assets",systemId]}),qc.invalidateQueries({queryKey:["one-line",systemId]}),qc.invalidateQueries({queryKey:["generators"]}),qc.invalidateQueries({queryKey:["ats"]}),qc.invalidateQueries({queryKey:["panels"]})]);navigate(`/systems/${systemId}?view=result`)}});
  const choose=(event:ChangeEvent<HTMLInputElement>)=>{const next=event.target.files?.[0]||null;if(pdfUrl)URL.revokeObjectURL(pdfUrl);setFile(next);setResult(null);setPdfUrl(next?URL.createObjectURL(next):"")};
  const updateEquipment=(id:string,patch:Partial<Equipment>)=>setResult(current=>current?{...current,equipment:current.equipment.map(item=>item.id===id?{...item,...patch}:item)}:current);
  const updateConnection=(id:string,patch:Partial<Connection>)=>setResult(current=>current?{...current,connections:current.connections.map(item=>item.id===id?{...item,...patch}:item)}:current);
  const selected=result?.equipment.filter(x=>x.include)||[]; const selectedIds=new Set(selected.map(x=>x.id));
  const validConnections=result?.connections.filter(x=>x.include&&selectedIds.has(x.source)&&selectedIds.has(x.target))||[];
  const duplicateTags=useMemo(()=>{const seen=new Set<string>(),dupes=new Set<string>();selected.forEach(x=>{const tag=x.tag.trim().toLowerCase();if(seen.has(tag))dupes.add(tag);seen.add(tag)});return dupes},[selected]);
  if(isPending)return <div className="center-screen">Checking access…</div>;
  if(me?.role!=="superadmin")return <Navigate to="/" replace/>;
  return <div className="pdf-import-page">
    <header className="pdf-import-hero"><div><span className="pdf-import-kicker">SUPERADMIN WORKFLOW</span><h2>Import electrical one-line from PDF</h2><p>Extract embedded drawing text locally, review every item and connection, then create equipment and a generated CPC one-line.</p></div><div className="pdf-import-privacy"><b>No AI or API keys</b><span>Deterministic PDF text patterns only</span></div></header>
    <ol className="pdf-import-steps">{["Upload PDF","Review equipment","Review connections","Choose destination","Create & generate"].map((label,i)=><li key={label} className={(i===0&&file)||(i===1&&result)||(i===2&&result)||(i===3&&systemId)?"done":""}><b>{i+1}</b><span>{label}</span></li>)}</ol>
    <section className="pdf-import-upload"><label className="pdf-drop"><input type="file" accept="application/pdf,.pdf" onChange={choose}/><span className="pdf-drop-icon">PDF</span><b>{file?.name||"Drop or choose a one-line PDF"}</b><small>Maximum 25 MB · selectable-text drawings give the best result</small></label><button className="header-btn primary" disabled={!file||extract.isPending} onClick={()=>file&&extract.mutate(file)}>{extract.isPending?"Extracting…":"Extract equipment"}</button></section>
    {(extract.error||commit.error)&&<div className="pdf-import-error" role="alert"><b>Extraction failed</b><span>{importErrorMessage(extract.error||commit.error)}</span><button type="button" onClick={()=>{extract.reset();commit.reset()}}>Dismiss</button></div>}
    {result&&<div className="pdf-import-workspace">
      <section className="pdf-preview-panel"><div className="pdf-panel-head"><div><b>{result.filename}</b><span>{result.pages} page{result.pages===1?"":"s"}</span></div><em>{result.method}</em></div>{pdfUrl&&<iframe title="Uploaded one-line PDF" src={pdfUrl}/>}</section>
      <div className="pdf-review-column">
        {result.warnings.map(w=><div className="pdf-warning" key={w}>⚠ {w}</div>)}
        <section className="pdf-review-card"><header><div><h3>Extracted equipment</h3><p>{selected.length} of {result.equipment.length} selected</p></div><button type="button" onClick={()=>setResult({...result,equipment:[...result.equipment,{id:`manual-${Date.now()}`,tag:"",type:"equipment",page:1,evidence:"Manually added",rating_amps:null,voltage:null,rating_kw:null,rating_kva:null,include:true}]})}>+ Add equipment</button></header>
          <div className="pdf-equipment-table"><table><thead><tr><th>Use</th><th>Tag</th><th>Type</th><th>Page</th><th>Amps</th><th>Volts</th></tr></thead><tbody>{result.equipment.map(item=><tr key={item.id} className={!item.include?"excluded":duplicateTags.has(item.tag.trim().toLowerCase())?"invalid":""}><td><input type="checkbox" checked={item.include} onChange={e=>updateEquipment(item.id,{include:e.target.checked})}/></td><td><input value={item.tag} onChange={e=>updateEquipment(item.id,{tag:e.target.value})}/><small title={item.evidence}>{item.evidence}</small></td><td><select value={item.type} onChange={e=>updateEquipment(item.id,{type:e.target.value})}>{EQUIPMENT_TYPES.map(type=><option key={type}>{type}</option>)}</select></td><td>{item.page}</td><td><input type="number" value={item.rating_amps??""} onChange={e=>updateEquipment(item.id,{rating_amps:e.target.value?+e.target.value:null})}/></td><td><input type="number" value={item.voltage??""} onChange={e=>updateEquipment(item.id,{voltage:e.target.value?+e.target.value:null})}/></td></tr>)}</tbody></table></div>{duplicateTags.size>0&&<p className="pdf-inline-error">Duplicate equipment tags must be corrected.</p>}
        </section>
        <section className="pdf-review-card"><header><div><h3>Connection review</h3><p>{validConnections.length} connections selected</p></div><button type="button" disabled={selected.length<2} onClick={()=>setResult({...result,connections:[...result.connections,{id:`manual-conn-${Date.now()}`,source:selected[0]?.id||"",target:selected[1]?.id||"",line:"shared",include:true}]})}>+ Add connection</button></header>
          <div className="pdf-connections">{result.connections.map(link=><div className={!link.include?"excluded":""} key={link.id}><input type="checkbox" checked={link.include} onChange={e=>updateConnection(link.id,{include:e.target.checked})}/><select value={link.source} onChange={e=>updateConnection(link.id,{source:e.target.value})}>{selected.map(x=><option value={x.id} key={x.id}>{x.tag||"Untitled"}</option>)}</select><span>→</span><select value={link.target} onChange={e=>updateConnection(link.id,{target:e.target.value})}>{selected.map(x=><option value={x.id} key={x.id}>{x.tag||"Untitled"}</option>)}</select><select value={link.line} onChange={e=>updateConnection(link.id,{line:e.target.value as Connection["line"]})}><option value="shared">Shared/load side</option><option value="emergency">Emergency</option><option value="normal">Normal</option></select></div>)}</div>
        </section>
        <section className="pdf-review-card pdf-destination"><header><div><h3>Destination</h3><p>Equipment will be created only after final confirmation.</p></div></header><div className="pdf-destination-grid"><label>Reseller<select value={resellerId} onChange={e=>{setResellerId(e.target.value);setCompanyId("");setSiteId("");setSystemId("")}}><option value="">Select…</option>{resellers.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select></label><label>Customer<select disabled={!resellerId} value={companyId} onChange={e=>{setCompanyId(e.target.value);setSiteId("");setSystemId("")}}><option value="">Select…</option>{companies.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select></label><label>Site<select disabled={!companyId} value={siteId} onChange={e=>{setSiteId(e.target.value);setSystemId("")}}><option value="">Select…</option>{sites.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select></label><label>System<select disabled={!siteId} value={systemId} onChange={e=>setSystemId(e.target.value)}><option value="">Select…</option>{systems.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select></label></div></section>
        <footer className="pdf-import-final"><div><b>Ready to create</b><span>{selected.length} equipment · {validConnections.length} connections · one generated diagram</span></div><button className="header-btn primary" disabled={!systemId||!selected.length||duplicateTags.size>0||commit.isPending} onClick={()=>commit.mutate()}>{commit.isPending?"Creating…":"Create equipment & generate one-line"}</button></footer>
      </div>
    </div>}
  </div>;
}
