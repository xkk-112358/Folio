import React,{useEffect,useLayoutEffect,useRef} from 'react';
import './reader-context.css';

export default function ReaderContextMenu({menu,onClose,onNote,onDelete,onAI,onTranslate,onOriginalEdit,onCopy}){
 const root=useRef();
 useLayoutEffect(()=>{const node=root.current;if(!node)return;const rect=node.getBoundingClientRect();node.style.left=Math.max(8,Math.min(menu.x,innerWidth-rect.width-8))+'px';node.style.top=Math.max(8,Math.min(menu.y,innerHeight-rect.height-8))+'px';node.querySelector('button:not(:disabled)')?.focus();},[menu]);
 useEffect(()=>{function outside(e){if(!root.current?.contains(e.target))onClose()}function key(e){if(e.key==='Escape'){e.preventDefault();onClose()}if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();const buttons=[...root.current.querySelectorAll('button:not(:disabled)')];const index=buttons.indexOf(document.activeElement);buttons[(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus()}}document.addEventListener('pointerdown',outside);document.addEventListener('keydown',key);window.addEventListener('resize',onClose);return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key);window.removeEventListener('resize',onClose)}},[onClose]);
 const run=action=>{onClose();action?.()};
 return <div ref={root} className="reader-context-menu" role="menu" aria-label="阅读操作" style={{left:menu.x,top:menu.y}} onContextMenu={e=>e.preventDefault()}>
  <small>第 {menu.page} 页{menu.kind==='image'?' · 图片':menu.kind==='formula'?' · 公式':''}</small>
  {onCopy&&<button role="menuitem" disabled={!menu.selectedText} onClick={()=>run(()=>onCopy(menu))}>复制</button>}
  <button role="menuitem" disabled={!menu.selectedText||menu.editing} onClick={()=>run(()=>onNote(menu))}>添加笔记</button>
  <button role="menuitem" disabled={!onTranslate||!menu.selectedText||menu.editing} onClick={()=>run(()=>onTranslate?.(menu))}>翻译</button>
  {menu.hidePage&&<button role="menuitem" disabled={menu.editing} onClick={()=>run(menu.hidePage)}>隐藏该页（文本／译文）</button>}
  <button role="menuitem" disabled={!menu.noteId} onClick={()=>run(()=>onDelete(menu.noteId))}>删除笔记</button>
  <button role="menuitem" disabled={!!menu.aiError||(!menu.text&&!menu.image)||menu.editing} title={menu.aiError||''} onClick={()=>run(()=>onAI(menu))}>添加入询问 AI</button>
  {menu.aiError&&<small role="status">{menu.aiError}</small>}
  {menu.editing?<><button role="menuitem" disabled={!menu.cancel} onClick={()=>run(menu.cancel)}>取消编辑</button><button role="menuitem" disabled={!menu.save} onClick={()=>run(menu.save)}>保存编辑</button></>:<button role="menuitem" disabled={!menu.edit&&!onOriginalEdit} onClick={()=>run(menu.edit||onOriginalEdit)}>{menu.edit?'编辑':'编辑（切换文本视图）'}</button>}
 </div>;
}
