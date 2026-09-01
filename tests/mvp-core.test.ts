import { describe, expect, it } from 'vitest';
import { araAsset, historyPush, historyUndo, LocalJobQueue, qcDurumu, siralaIsler, varsayilanMaterial } from '../src/mvp-core';

describe('MVP 4-9 çekirdeği', () => {
  it('materyal varsayılanını ve iş önceliğini tanımlar', () => {
    expect(varsayilanMaterial().profile).toBe('Vertex Color');
    expect(siralaIsler([{id:'1',name:'a',priority:'Düşük',state:'Bekliyor',progress:0},{id:'2',name:'b',priority:'Yüksek',state:'Bekliyor',progress:0}])[0].id).toBe('2');
  });
  it('QC raporunu sınıflandırır', () => expect(qcDurumu({geometry:90,texture:0,similarity:0,watertight:true,vertices:1,faces:1,warnings:[]})).toBe('Geçti'));
  it('çok seviyeli geri alma yapar', () => expect(historyUndo(historyPush({past:[],present:1,future:[]},2)).present).toBe(1));
  it('yerel iş kuyruğunu önceliğe göre sıralar', () => { const q = new LocalJobQueue(); q.add({id:'n',name:'normal',priority:'Normal',state:'Bekliyor',progress:0}); q.add({id:'y',name:'yüksek',priority:'Yüksek',state:'Bekliyor',progress:0}); expect(q.next()?.id).toBe('y'); });
  it('asset kayıtlarında yerel arama yapar', () => expect(araAsset([{id:'1',name:'Masa',tags:['wood'],category:'Mobilya',favorite:false,versions:[]}], 'wood')).toHaveLength(1));
});
