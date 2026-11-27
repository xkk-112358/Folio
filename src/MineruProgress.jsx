import React from 'react';

export default function MineruProgress({status,progress}){
 const failed=status==='failed',percent=Number.isFinite(progress?.percent)?progress.percent:undefined;
 return <div className="mineru-progress"><span>{failed?'解析失败':progress?.label||(status==='pending'?'等待解析队列…':'正在解析正文、公式与图表…')}{!failed&&percent!==undefined?` ${Math.round(percent)}%`:''}</span>{!failed&&<progress aria-label="MinerU 解析进度" max="100" value={percent}/>}</div>;
}
