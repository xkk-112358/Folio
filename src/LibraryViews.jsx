import React,{useEffect,useState} from 'react';
import {Star,Trash2,FileText,FolderOpen,StickyNote,ArrowUpRight,Pencil} from 'lucide-react';

export function useLibraryView(key){
 const [value,setValue]=useState(()=>{try{return localStorage.getItem(key)==='list'?'list':'cards'}catch{return 'cards'}});
 useEffect(()=>{try{localStorage.setItem(key,value)}catch{}},[key,value]);
 return [value,setValue];
}
export function ViewSelect({label,value,onChange}){
 return <label className="library-view-select">{label}<select aria-label={label} value={value} onChange={e=>onChange(e.target.value)}><option value="cards">图标</option><option value="list">详细信息（列表）</option></select></label>;
}
function documentDate(value){
 const date=new Date(value),pad=n=>String(n).padStart(2,'0');
 return Number.isNaN(date.getTime())?'—':`${date.getFullYear()}/${pad(date.getMonth()+1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function EntryIcon({entry}){
 return <span className={'file-icon '+(entry.folder?'folder':entry.type)}>{entry.folder?<FolderOpen size={21}/>:<FileText size={21}/>}<small>{entry.folder?'文件夹':entry.type.toUpperCase()}</small></span>;
}
function EntryActions({entry,onPatch,onDelete,onRename,pending}){
 const label=entry.folder?'文件夹':'文献';
 return <><button className="icon-button" title={`${entry.favorite?'取消收藏':'收藏'}${label}：${entry.title}`} aria-label={`${entry.favorite?'取消收藏':'收藏'}${label}：${entry.title}`} disabled={entry.folder&&pending} onClick={()=>onPatch(entry,{favorite:!entry.favorite})}><Star size={16} fill={entry.favorite?'#c39545':'none'} color={entry.favorite?'#c39545':'currentColor'}/></button>{entry.folder&&<button className="icon-button" title={`重命名文件夹：${entry.title}`} aria-label={`重命名文件夹：${entry.title}`} onClick={()=>onRename(entry)}><Pencil size={15}/></button>}{!entry.demo&&<button className="icon-button" title={`删除${label}：${entry.title}`} aria-label={`删除${label}：${entry.title}`} onClick={()=>onDelete(entry)}><Trash2 size={15}/></button>}</>;
}
export function LibraryEntries({entries,view,notes,onOpen,onPatch,onDelete,onRename,pending}){
 const count=entry=>entry.folder?'—':notes.filter(n=>n.documentId===entry.id).length;
 const status=entry=>entry.folder?`${entry.count} 篇文献`:entry.status;
 const actions=entry=><EntryActions entry={entry} onPatch={onPatch} onDelete={onDelete} onRename={onRename} pending={pending}/>;
 const openEntry=(event,entry)=>{if(!event.target.closest('button,a,input,select,textarea'))onOpen(entry)};
 if(view==='list')return <>{[true,false].map(folder=>{const items=entries.filter(entry=>Boolean(entry.folder)===folder);return items.length>0&&<div className="compact-table-wrap library-entry-section" key={String(folder)}><table className="compact-library-table compact-documents-table"><caption className="visually-hidden">{folder?'文件夹':'文献'}详细信息</caption><thead><tr><th>{folder?'文件夹':'文献'}</th><th>日期</th><th>状态</th><th>笔记</th><th>操作</th></tr></thead><tbody>{items.map(d=><tr className="library-entry-row" onClick={event=>openEntry(event,d)} key={`${d.folder?'folder':'document'}-${d.id}`}><td><div className="compact-document-name"><EntryIcon entry={d}/><div><button className="compact-title" onClick={()=>onOpen(d)}>{d.title}</button><small>{(d.tags||[]).join('、')||(d.folder?'文件夹':'未分类')}</small></div></div></td><td><time dateTime={d.createdAt}>{documentDate(d.createdAt)}</time></td><td>{status(d)}</td><td>{count(d)}</td><td><div className="compact-actions">{actions(d)}</div></td></tr>)}</tbody></table></div>})}</>;
 return <div className="document-grid">{entries.map(d=><article className="doc-card" onClick={event=>openEntry(event,d)} key={`${d.folder?'folder':'document'}-${d.id}`}><div className="card-top"><EntryIcon entry={d}/><div className="card-controls"><span className={'read-status status-'+(d.status||'')}>{status(d)}</span>{actions(d)}</div></div><button className="doc-title" onClick={()=>onOpen(d)}>{d.title}</button><div className="doc-meta">{d.folder?documentDate(d.createdAt):<>{d.author||'本地导入'}<span>·</span>{d.year||new Date(d.createdAt).getFullYear()}</>}</div><div className="tag-list">{d.tags?.length?d.tags.map(t=><span key={t}>{t}</span>):<span>{d.folder?'文件夹':'未分类'}</span>}</div><div className="card-footer"><span>{d.folder?<FolderOpen size={13}/>:<StickyNote size={13}/>} {d.folder?`${d.count} 篇文献`:`${count(d)} 条笔记`}</span><button onClick={()=>onOpen(d)}>{d.folder?'打开文件夹':'继续阅读'} <ArrowUpRight size={15}/></button></div></article>)}</div>;
}
export function NotesLibrary({notes,documents,documentId,category,view,NoteOptions,onChange,onOpen}){
 const matches=notes.filter(n=>(documentId==='all'||n.documentId===documentId)&&(category==='all'||(n.kind==='translation'?'vocabulary':n.category||'note')===category));
 const ids=[...new Set(matches.map(n=>n.documentId))];
 return <>{!matches.length&&<p className="folder-hint" role="status">没有符合筛选条件的笔记。</p>}{ids.map(id=>{const document=documents.find(d=>d.id===id),items=matches.filter(n=>n.documentId===id);return <section className="notes-document-group" key={id}><h2><button disabled={!document} onClick={()=>onOpen(document,items[0].page)}>{document?.title||'文献不可用'}</button><small>{items.length} 条</small></h2>{view==='cards'?<div className="all-notes">{items.map(n=><article className="note-card" key={n.id}><NoteOptions note={n} onChange={onChange}/><button className="note-location" disabled={!document} onClick={()=>onOpen(document,n.page)} aria-label={`打开第 ${n.page} 页笔记`}>{n.quote&&<blockquote>{n.quote}</blockquote>}<p>{n.text}</p></button><small>第 {n.page} 页 · {new Date(n.createdAt).toLocaleDateString('zh-CN')}</small></article>)}</div>:<div className="compact-table-wrap"><table className="compact-library-table compact-notes-table"><caption className="visually-hidden">{document?.title||'文献'}的笔记</caption><thead><tr><th>页码</th><th>摘录</th><th>笔记 / 译文</th><th>分类 / 日期</th><th>设置</th></tr></thead><tbody>{items.map(n=><tr key={n.id}><td><button className="compact-title" disabled={!document} onClick={()=>onOpen(document,n.page)}>第 {n.page} 页</button></td><td><div className="compact-excerpt" title={n.quote}>{n.quote||'—'}</div></td><td><button className="compact-excerpt compact-title" title={n.text} disabled={!document} onClick={()=>onOpen(document,n.page)}>{n.text||'仅高亮'}</button></td><td>{n.kind==='translation'||n.category==='vocabulary'?'词汇':'笔记'}<small>{new Date(n.createdAt).toLocaleDateString('zh-CN')}</small></td><td><NoteOptions note={n} onChange={onChange}/></td></tr>)}</tbody></table></div>}</section>})}</>;
}
