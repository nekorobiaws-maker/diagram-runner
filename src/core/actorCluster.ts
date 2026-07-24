// 待機中の重なりクラスタリング（×Nバッジ用）。DOM非依存の純粋関数。
//
// 要件（ユーザー要望）: 待機（順番待ち）で複数キャラが同じ場所に滞留すると完全に重なってしまい、
// 何人並んでいるか分からない。重なっている人数をキャラの上に「×N」で表示する。
//
// 誤爆防止方針: 「走行中の一瞬の交差ですれ違いに×2が出てチラつく」を避けるため、呼び出し側
// （OverlayRenderer）はActorState.stationary===trueのactorのみをこの関数に渡すこと。
// この関数自体はstationaryを判定しない（座標だけを受け取る汎用の近接クラスタリング）。

export interface ClusterPoint {
  x: number;
  y: number;
}

export interface ActorCluster {
  /** クラスタの代表点（=indices[0]の座標。先頭に登録された点をそのまま採用する） */
  x: number;
  y: number;
  /** このクラスタに属する入力配列のインデックス一覧（登録順） */
  indices: number[];
}

/**
 * 近接する点をグルーピングする（Union-Find。「AがBに近く、BがCに近ければ、AとCが直接
 * radius以内でなくても同一クラスタ」という推移的な連結を許容するシンプルな仕様）。
 * actor数は最大でもTRAFFIC_COUNT_MAX(50)程度のため、O(n^2)の総当たりで十分高速。
 * 副作用ゼロ・状態ゼロの純粋関数（同一入力なら常に同一の分割結果になる。indices内の順序も
 * 入力配列の登録順で決定的）。
 */
export function clusterNearbyPoints(points: readonly ClusterPoint[], radius: number): ActorCluster[] {
  const n = points.length;
  const parent = Array.from({ length: n }, (_, i) => i);

  function find(i: number): number {
    let root = i;
    while (parent[root] !== root) root = parent[root]!;
    while (parent[i] !== root) {
      const next = parent[i]!;
      parent[i] = root;
      i = next;
    }
    return root;
  }

  function union(a: number, b: number): void {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  }

  const r2 = radius * radius;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = points[i]!.x - points[j]!.x;
      const dy = points[i]!.y - points[j]!.y;
      if (dx * dx + dy * dy <= r2) union(i, j);
    }
  }

  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const arr = groups.get(root);
    if (arr) arr.push(i);
    else groups.set(root, [i]);
  }

  const clusters: ActorCluster[] = [];
  for (const indices of groups.values()) {
    const first = points[indices[0]!]!;
    clusters.push({ x: first.x, y: first.y, indices });
  }
  return clusters;
}
