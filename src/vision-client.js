import * as pdfjs from 'pdfjs-dist';
import {appFetch as fetch,documentFileUrl} from './static-transport.js';
export async function visionRequest(id, route, {signal, source, body} = {}) {
  const response = await fetch(`/api/documents/${id}/${route}${source ? '?source='+encodeURIComponent(source) : ''}`, {signal, ...(body === undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  const data = await response.json();
  if (!response.ok) throw Object.assign(Error(data.error || 'OCR 请求失败'), data.code==='EMPTY_REGION'?{code:data.code,region:data.region,source}:{});
  return data;
}
export async function runVision(id, signal, progress) {
  let status = await visionRequest(id,'vision',{signal});
  status = await visionRequest(id,'vision/start',{signal,source:status.source,body:{}});
  if (status.complete) return visionRequest(id,'structure',{signal,source:status.source});
  const task = pdfjs.getDocument({url:documentFileUrl(id),isEvalSupported:false});
  let render;
  const cancel = () => { render?.cancel(); };
  signal.addEventListener('abort',cancel);
  try {
    const pdf = await task.promise;
    for (let number=1; number<=pdf.numPages; number++) {
      signal.throwIfAborted();
      if (status.completedPages.includes(number)) continue;
      const page = await pdf.getPage(number), original = page.getViewport({scale:1});
      const scale = Math.min(2,2200/Math.max(original.width,original.height),Math.sqrt(4000000/(original.width*original.height)));
      const viewport = page.getViewport({scale}), canvas = document.createElement('canvas');
      try {
        canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
        render = page.render({canvasContext:canvas.getContext('2d'),viewport,intent:'print'});
        await render.promise;
        signal.throwIfAborted();
        const request = (suffix,image) => visionRequest(id,`vision/pages/${number}${suffix}`,{signal,source:status.source,body:{image}});
        if (!status.layouts[number]) {
          progress(`视觉 OCR：第 ${number} / ${pdf.numPages} 页 · 布局分析（不转录正文）`);
          status = await request('',canvas.toDataURL('image/jpeg',.9));
        }
        // At most 96 roots, each split twice: at most 672 regional calls per page.
        // Errors stop immediately; only an explicit bounded split advances automatically.
        let budget = 672;
        while (!status.completedPages.includes(number)) {
          signal.throwIfAborted();
          const regions = status.layouts[number].regions;
          const region = regions.find(r=>!r.blocks && !r.children);
          if (region?.failure?.code==='EMPTY_REGION') throw Object.assign(Error('区域返回空数组，请人工核对。'),{code:'EMPTY_REGION',region:region.failure.region,source:status.source});
          if (!region || region.blocked) throw Error(`第 ${number} 页区域 ${region?.id || '?'} 无法继续：已达到拆分上限或完整图表输出被截断。已成功区域已保存。`);
          if (--budget < 0) throw Error('已达到本页区域处理上限；已保存结果可继续。');
          const leaves = regions.filter(r=>!r.children);
          progress(`视觉 OCR：第 ${number} / ${pdf.numPages} 页 · 区域 ${leaves.filter(r=>r.blocks).length+1} / ${leaves.length} · ${region.type} (${region.id})`);
          const crop = document.createElement('canvas');
          try {
            const [x,y,w,h] = region.rect;
            crop.width = Math.max(1,Math.ceil(w*scale)); crop.height = Math.max(1,Math.ceil(h*scale));
            crop.getContext('2d').drawImage(canvas,x*scale,y*scale,w*scale,h*scale,0,0,crop.width,crop.height);
            status = await request('/'+region.id,crop.toDataURL('image/jpeg',.92));
          } finally {crop.width = crop.height = 0;}
        }
      } catch (error) {
        if (signal.aborted) throw signal.reason;
        throw Object.assign(Error(`第 ${number} 页：${error.message} 已成功区域已保存，点击“开始 / 继续”恢复。`),error.code==='EMPTY_REGION'?{code:error.code,region:error.region,source:error.source}:{});
      } finally {canvas.width = canvas.height = 0;page.cleanup();}
    }
    signal.throwIfAborted();
    return await visionRequest(id,'vision/complete',{signal,source:status.source,body:{}});
  } finally { signal.removeEventListener('abort',cancel); await task.destroy(); }
}
