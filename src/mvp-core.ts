export type MaterialProfile = 'Vertex Color' | 'Simple Texture' | 'PBR Planı';
export type QualityReport = { geometry: number; texture: number; similarity: number; watertight: boolean; vertices: number; faces: number; warnings: string[] };
export type Job = { id: string; name: string; priority: 'Yüksek' | 'Normal' | 'Düşük'; state: 'Bekliyor' | 'Çalışıyor' | 'Tamamlandı' | 'Hata' | 'İptal'; progress: number };

export const varsayilanMaterial = (): { profile: MaterialProfile; baseColor: string; roughness: number; metallic: number; note: string } => ({ profile: 'Vertex Color', baseColor: '#ffffff', roughness: .55, metallic: 0, note: 'TripoSR bu bilgisayarda vertex renkli GLB üretir; UV/PBR atlası uygun bir doku adaptörüyle eklenecektir.' });
export const siralaIsler = (jobs: Job[]) => [...jobs].sort((a,b) => ({Yüksek:0,Normal:1,Düşük:2}[a.priority]-({Yüksek:0,Normal:1,Düşük:2}[b.priority])));
export const qcDurumu = (report: QualityReport) => report.warnings.length ? 'Uyarı' : report.geometry >= 70 ? 'Geçti' : 'İnceleme gerekli';
export type HistoryState<T> = { past: T[]; present: T; future: T[] };
export const historyPush = <T,>(state: HistoryState<T>, next: T): HistoryState<T> => ({ past: [...state.past, state.present], present: next, future: [] });
export const historyUndo = <T,>(state: HistoryState<T>): HistoryState<T> => state.past.length ? { past: state.past.slice(0,-1), present: state.past.at(-1) as T, future: [state.present,...state.future] } : state;
export const historyRedo = <T,>(state: HistoryState<T>): HistoryState<T> => state.future.length ? { past: [...state.past,state.present], present: state.future[0], future: state.future.slice(1) } : state;
export class LocalJobQueue {
  private jobs: Job[] = [];
  add(job: Job) { this.jobs.push(job); this.jobs = siralaIsler(this.jobs); return this.snapshot(); }
  cancel(id: string) { this.jobs = this.jobs.map(job => job.id === id && job.state === 'Bekliyor' ? { ...job, state: 'İptal' } : job); return this.snapshot(); }
  next() { return this.jobs.find(job => job.state === 'Bekliyor'); }
  snapshot() { return [...this.jobs]; }
}
export type AssetRecord = { id: string; name: string; tags: string[]; category: string; favorite: boolean; versions: string[]; outputPath?: string };
export const araAsset = (assets: AssetRecord[], query: string) => { const q = query.trim().toLocaleLowerCase('tr-TR'); return assets.filter(asset => !q || [asset.name, asset.category, ...asset.tags].join(' ').toLocaleLowerCase('tr-TR').includes(q)); };
