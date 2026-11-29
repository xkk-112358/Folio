import test from 'node:test';
import assert from 'node:assert/strict';
import {graphLayout} from '../src/graph-layout.js';

const nodes=[
 {id:'root',parentId:null,label:'Root'},
 {id:'a',parentId:'root',label:'A'},{id:'b',parentId:'root',label:'B'},{id:'c',parentId:'root',label:'C'},
 {id:'a1',parentId:'a',label:'A1'},{id:'a2',parentId:'a',label:'A2'},{id:'a3',parentId:'a',label:'A3'},
 {id:'b1',parentId:'b',label:'B1'},{id:'c1',parentId:'c',label:'C1'},{id:'c2',parentId:'c',label:'C2'}
];

test('tree layout centers the root between balanced left and right subtrees',()=>{
 const {positions,edges,width}=graphLayout(nodes,'tree');
 const root=positions.get('root'),left=positions.get('a'),right=positions.get('b');
 assert.ok(root.x>left.x&&root.x<right.x);
 const leaves=nodes.filter(node=>node.id!=='root'&&nodes.every(child=>child.parentId!==node.id)).map(node=>positions.get(node.id));
 assert.ok(Math.abs(root.y-(Math.min(...leaves.map(point=>point.y))+Math.max(...leaves.map(point=>point.y)))/2)<=75);
 assert.ok(Math.abs((right.x-root.x)-(root.x-left.x))<=1);
 assert.ok(width>right.x);
 assert.equal(edges.length,nodes.length-1);
});

test('collapsed root stays centered and hides descendants',()=>{
 const {visible,positions}=graphLayout(nodes,'tree',{root:true});
 assert.deepEqual(visible.map(node=>node.id),['root']);
 assert.ok(positions.get('root').x>0);
});
