// レーン＋分岐モード（round3 機能4/5→round5で4モード化）。DOM非依存の純粋関数群。
//
// 設計方針（round5計画書「分岐スイッチの4モード化」参照）:
// - レーンは「独立したTimelineを持つ巡回コース」。全エッジはちょうど1レーンに所属する
//   （安全網: 未所属エッジはlanes[0]末尾へ回収、実在しないid参照は無視）。
// - 分岐ノード（出次数2以上）はノードごとにBranchModeを持つ（キー無し='sequential'）。
//   - sequential: 従来どおり全枝を1トラック内でDFS順に走行（変更なし）
//   - alternate: バリアント直列連結（round3の交互分岐と完全に同じロジック。周回ごとに枝が切り替わる）
//   - simultaneous: 並行トラックオーバーレイ（round5新規。分岐点でキャラが枝数分に分裂する）
//   - { only: edgeId }: 指定枝のみ走行（round5新規。非選択枝とその専属下流は走行対象外になる）
// - 「除外(v) = レーンの候補エッジのうち、選択なし(reachable_all)では到達できたのに
//   選択(reachable_v)では到達できなくなったエッジ」をresolveRouteStateの再利用で求める。
//   手動配置で最初から非連結なエッジ（reachable_allにも入らない）はこのロジックでは絶対に
//   除外されない＝常に残る（round3計画の設計判断③を全モードで踏襲）。
// - simultaneousは「並行トラック数分のTimelineを重畳描画する」方式（LaneRuntime.timelines[]）。
//   sceneAt/Player/GIF本体は無変更のまま、render層がトラックごとにsceneAtを呼ぶだけで成立する。

import { buildTimeline } from './buildTimeline.ts';
import { segmentEndPoint } from './scene.ts';
import { computeTourPlan, resolveRouteState } from './traversal.ts';
import type {
  BranchMode,
  EdgeEndAction,
  EdgePath,
  IdleSegment,
  LaneDef,
  Pt,
  RouteConfig,
  Timeline,
  TimelineSegment,
} from './types.ts';
import {
  ALTERNATING_VARIANT_MAX,
  DEFAULT_TRAFFIC_COUNT,
  SIMULTANEOUS_RAW_ENUM_MAX,
  SIMULTANEOUS_TRACK_MAX,
  TRAFFIC_COUNT_MAX,
  TRAFFIC_COUNT_MIN,
} from './constants.ts';

// --- 既定値 -------------------------------------------------------------------

/** 経路編集なしの既定値。lane-1に全エッジをcomputeTourPlan順で割り当てる */
export function defaultRouteConfig(edges: readonly EdgePath[]): RouteConfig {
  const tourPlan = computeTourPlan(edges);
  return {
    disabledEdgeIds: new Set<string>(),
    branchModes: new Map<string, BranchMode>(),
    endActions: new Map<string, EdgeEndAction>(),
    excludedNodeIds: new Set<string>(),
    lanes: [
      {
        id: 'lane-1',
        name: 'レーン1',
        characterId: null,
        edgeIds: tourPlan.edgeOrder,
        speed: 1,
        // round14: 既定は「ヘッダの全体キャラ数に追従」を表すnull
        actorCount: null,
      },
    ],
    defaultActorCount: DEFAULT_TRAFFIC_COUNT,
  };
}

// --- 不変条件の安全網（未所属エッジ回収・陳腐化id無視） ------------------------

/**
 * config.lanesを「全エッジがちょうど1レーンに所属する」不変条件を満たす形に正規化する。
 * - 実在しないedgeId参照（陳腐化id）は無視する
 * - 複数レーンに同じidが重複していたら、最初に登場したレーンの所有として扱う
 * - どのレーンにも属さないエッジ（新規追加分含む）はlanes[0]の末尾へedges配列順で追加する
 * 純粋関数・決定的。lanes配列が空の場合は空配列を返す（buildLaneRuntimes側で空扱いする）。
 */
export function resolveEffectiveLanes(edges: readonly EdgePath[], config: RouteConfig): LaneDef[] {
  if (config.lanes.length === 0) return [];
  const validIds = new Set(edges.map((e) => e.id));
  const consumed = new Set<string>();

  const effective: {
    id: string;
    name: string;
    characterId: string | null;
    edgeIds: string[];
    speed: number;
    actorCount: number | null;
  }[] = config.lanes.map((lane) => ({
    id: lane.id,
    name: lane.name,
    characterId: lane.characterId,
    edgeIds: [],
    speed: lane.speed,
    actorCount: lane.actorCount,
  }));

  config.lanes.forEach((lane, laneIdx) => {
    for (const id of lane.edgeIds) {
      if (!validIds.has(id)) continue; // 陳腐化id無視
      if (consumed.has(id)) continue; // 重複所属は最初のレーンを優先
      consumed.add(id);
      effective[laneIdx]!.edgeIds.push(id);
    }
  });

  // 未所属エッジ（どのレーンにも無い）をedges配列順でlanes[0]末尾へ回収
  for (const e of edges) {
    if (!consumed.has(e.id)) {
      effective[0]!.edgeIds.push(e.id);
      consumed.add(e.id);
    }
  }

  return effective;
}

// --- 純粋な設定操作（config, ...) => RouteConfig ------------------------------

/** 既存レーンidの最大数値サフィックス+1を採番する（'lane-1'等。決定的） */
function nextLaneId(lanes: readonly LaneDef[]): string {
  let max = 0;
  for (const lane of lanes) {
    const m = /^lane-(\d+)$/.exec(lane.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `lane-${max + 1}`;
}

/** 新規レーンを追加する。名前・idは既存の最大N+1から決定的に採番する */
export function addLane(config: RouteConfig): RouteConfig {
  const id = nextLaneId(config.lanes);
  const suffix = id.slice('lane-'.length);
  const newLane: LaneDef = {
    id,
    name: `レーン${suffix}`,
    characterId: null,
    edgeIds: [],
    speed: 1,
    // round14: 新規レーンもヘッダの全体キャラ数に追従する（既定null）
    actorCount: null,
  };
  return { ...config, lanes: [...config.lanes, newLane] };
}

/** レーンを削除する。lanes[0]（既定レーン）は削除不可（no-op）。所属エッジはlanes[0]末尾へ返却する */
export function removeLane(config: RouteConfig, laneId: string): RouteConfig {
  if (config.lanes.length === 0) return config;
  if (laneId === config.lanes[0]!.id) return config; // 既定レーンは削除不可
  const idx = config.lanes.findIndex((l) => l.id === laneId);
  if (idx < 0) return config; // 存在しないid → no-op

  const removed = config.lanes[idx]!;
  const nextLanes = config.lanes
    .filter((_, i) => i !== idx)
    .map((lane) => {
      if (lane.id !== config.lanes[0]!.id) return lane;
      return { ...lane, edgeIds: [...lane.edgeIds, ...removed.edgeIds] };
    });
  return { ...config, lanes: nextLanes };
}

/** レーン名を変更する。存在しないidはno-op */
export function renameLane(config: RouteConfig, laneId: string, name: string): RouteConfig {
  const lanes = config.lanes.map((lane) => (lane.id === laneId ? { ...lane, name } : lane));
  return { ...config, lanes };
}

/** レーンの既定キャラを設定する。null=グローバル既定キャラに追従。存在しないidはno-op */
export function setLaneCharacter(config: RouteConfig, laneId: string, characterId: string | null): RouteConfig {
  const lanes = config.lanes.map((lane) => (lane.id === laneId ? { ...lane, characterId } : lane));
  return { ...config, lanes };
}

/**
 * エッジをレーン間・レーン内で移動する（D&D並べ替え兼レーン間移動の共通経路）。
 * 1. edgeIdを現在所属しているレーンから除去する
 * 2. targetLaneIdのedgeIdsのtargetIndex位置（[0,length]にクランプ）へ挿入する
 * targetLaneIdが存在しなければlanes[0]へフォールバックする。存在しないedgeIdはno-op。
 */
export function moveEdge(
  config: RouteConfig,
  edgeId: string,
  targetLaneId: string,
  targetIndex: number,
): RouteConfig {
  const belongsSomewhere = config.lanes.some((lane) => lane.edgeIds.includes(edgeId));
  if (!belongsSomewhere) return config;

  const removed = config.lanes.map((lane) => ({
    ...lane,
    edgeIds: lane.edgeIds.filter((id) => id !== edgeId),
  }));

  const targetExists = removed.some((lane) => lane.id === targetLaneId);
  const resolvedTargetLaneId = targetExists ? targetLaneId : removed[0]!.id;

  const lanes = removed.map((lane) => {
    if (lane.id !== resolvedTargetLaneId) return lane;
    const clampedIndex = Math.min(Math.max(targetIndex, 0), lane.edgeIds.length);
    const next = [...lane.edgeIds];
    next.splice(clampedIndex, 0, edgeId);
    return { ...lane, edgeIds: next };
  });

  return { ...config, lanes };
}

// --- round12: 範囲選択→複数エッジ一括レーン移動 -------------------------------

/**
 * edgeIdsをconfig.lanes定義順→各レーン内edgeIds順で整列した配列を返す（resolveEffectiveLanesと
 * 同一の走査方針）。重複除去し、どのレーンにも属さないidは落とす（moveEdgeのbelongsSomewhere
 * no-op規約と整合。落とすことでconfigへ勝手に追加しない）。結果順はedgeIdsの入力順ではなく
 * レーン構造にのみ依存する（決定的・入力順非依存）。
 */
export function orderEdgeIdsByLanes(config: RouteConfig, edgeIds: readonly string[]): string[] {
  const wanted = new Set(edgeIds);
  const added = new Set<string>();
  const result: string[] = [];
  for (const lane of config.lanes) {
    for (const id of lane.edgeIds) {
      if (!wanted.has(id)) continue;
      if (added.has(id)) continue;
      added.add(id);
      result.push(id);
    }
  }
  return result;
}

/**
 * 複数エッジを一括で全レーンから除去し、targetLaneId末尾へ与えられた順（重複除去済み）で
 * 挿入する（moveEdgeの複数版。D&D1本ずつではなくレーン純関数合成→1回のrebuildで済ませるため
 * round12で新設）。どのレーンにも属さない（=belongsSomewhereでない）idは無視し、有効なidが
 * 1本も無ければconfigをそのまま返す（同一参照。呼び出し側のno-op判定に使える）。
 * targetLaneIdが存在しなければmoveEdgeと同じくlanes[0]へフォールバックする。
 */
export function moveEdgesToLane(config: RouteConfig, edgeIds: readonly string[], targetLaneId: string): RouteConfig {
  const belongsSomewhere = new Set<string>();
  for (const lane of config.lanes) {
    for (const id of lane.edgeIds) belongsSomewhere.add(id);
  }

  const seen = new Set<string>();
  const validIds: string[] = [];
  for (const id of edgeIds) {
    if (!belongsSomewhere.has(id)) continue; // 未所属id無視
    if (seen.has(id)) continue; // 重複除去
    seen.add(id);
    validIds.push(id);
  }
  if (validIds.length === 0) return config; // 有効idが0本ならconfig同一参照

  const validSet = new Set(validIds);
  const removed = config.lanes.map((lane) => ({
    ...lane,
    edgeIds: lane.edgeIds.filter((id) => !validSet.has(id)),
  }));

  const targetExists = removed.some((lane) => lane.id === targetLaneId);
  const resolvedTargetLaneId = targetExists ? targetLaneId : removed[0]!.id;

  const lanes = removed.map((lane) => {
    if (lane.id !== resolvedTargetLaneId) return lane;
    return { ...lane, edgeIds: [...lane.edgeIds, ...validIds] };
  });

  return { ...config, lanes };
}

/**
 * addLane→moveEdgesToLaneの合成（addLaneWithEdgeActionの複数版）。採番はaddLane（nextLaneId）と
 * 完全互換。有効なedgeIdが1本も無ければレーンを追加せず、laneId: nullを返す（空のレーンを
 * 作らない安全網。moveEdgesToLaneの0本判定と同じ基準をaddLane前に前もって行う）。
 */
export function moveEdgesToNewLane(
  config: RouteConfig,
  edgeIds: readonly string[],
): { config: RouteConfig; laneId: string | null } {
  const belongsSomewhere = new Set<string>();
  for (const lane of config.lanes) {
    for (const id of lane.edgeIds) belongsSomewhere.add(id);
  }
  const hasValid = edgeIds.some((id) => belongsSomewhere.has(id));
  if (!hasValid) return { config, laneId: null };

  const withNewLane = addLane(config);
  const newLane = withNewLane.lanes[withNewLane.lanes.length - 1]!;
  const nextConfig = moveEdgesToLane(withNewLane, edgeIds, newLane.id);
  return { config: nextConfig, laneId: newLane.id };
}

/** エッジの通行禁止フラグを設定する（レーン所属は維持したまま走行対象外にする） */
export function setEdgeDisabled(config: RouteConfig, edgeId: string, disabled: boolean): RouteConfig {
  const next = new Set(config.disabledEdgeIds);
  if (disabled) next.add(edgeId);
  else next.delete(edgeId);
  return { ...config, disabledEdgeIds: next };
}

/**
 * ノードの経路除外を設定する（round4 機能A）。excludedNodeIdsはdisabledEdgeIdsとは
 * 独立した集合として保持する（接続エッジの手動チェック状態を上書きしないため。
 * 復帰時はexcludedNodeIdsから外すだけで、各エッジは自身のdisabledEdgeIdsの状態へ
 * 正確に戻る）。
 */
export function setNodeExcluded(config: RouteConfig, nodeId: string, excluded: boolean): RouteConfig {
  const next = new Set(config.excludedNodeIds);
  if (excluded) next.add(nodeId);
  else next.delete(nodeId);
  return { ...config, excludedNodeIds: next };
}

/** レーン速度を設定する（round4）。有限かつ0より大きくない値はno-op */
export function setLaneSpeed(config: RouteConfig, laneId: string, speed: number): RouteConfig {
  if (!Number.isFinite(speed) || speed <= 0) return config;
  const lanes = config.lanes.map((lane) => (lane.id === laneId ? { ...lane, speed } : lane));
  return { ...config, lanes };
}

/**
 * レーン別トラフィック数を設定する（round4→round14でnull許容化）。
 * count===null: レーンの上書きを解除し、ヘッダの全体既定値（defaultActorCount）に追従させる
 *   （サイドバーの「既定に戻す」導線が呼ぶ）。
 * count: number: floor後TRAFFIC_COUNT_MIN..MAXへクランプして上書きする。非有限値はno-op。
 */
export function setLaneActorCount(config: RouteConfig, laneId: string, count: number | null): RouteConfig {
  if (count !== null && !Number.isFinite(count)) return config;
  const nextValue = count === null ? null : Math.min(TRAFFIC_COUNT_MAX, Math.max(TRAFFIC_COUNT_MIN, Math.floor(count)));
  const lanes = config.lanes.map((lane) => (lane.id === laneId ? { ...lane, actorCount: nextValue } : lane));
  return { ...config, lanes };
}

/**
 * ヘッダの「全体のキャラ数」既定値を設定する（round14）。setLaneActorCountの数値クランプ規則と同一
 * （floor後TRAFFIC_COUNT_MIN..MAXへクランプ。非有限値はno-op）。lane.actorCount===nullのレーンは
 * buildLaneRuntimes解決時にこの値へ即座に追従する。
 */
export function setDefaultActorCount(config: RouteConfig, count: number): RouteConfig {
  if (!Number.isFinite(count)) return config;
  const clamped = Math.min(TRAFFIC_COUNT_MAX, Math.max(TRAFFIC_COUNT_MIN, Math.floor(count)));
  return { ...config, defaultActorCount: clamped };
}

/**
 * エッジが除外ノードに接しているか（round4）。buildLaneRuntimesのcandidateEdgesフィルタと
 * UI側（サイドバーの「除外由来」表示・ヒットテスト後の実効判定）の判定を一元化する。
 */
export function edgeTouchesExcludedNode(edge: EdgePath, excludedNodeIds: ReadonlySet<string>): boolean {
  return (
    (edge.sourceId != null && excludedNodeIds.has(edge.sourceId)) ||
    (edge.targetId != null && excludedNodeIds.has(edge.targetId))
  );
}

/** エッジの終了アクションを設定する。null=なし（マップから削除） */
export function setEdgeEndAction(config: RouteConfig, edgeId: string, action: EdgeEndAction | null): RouteConfig {
  const next = new Map(config.endActions);
  if (action == null) next.delete(edgeId);
  else next.set(edgeId, action);
  return { ...config, endActions: next };
}

/**
 * ノードの分岐モードを設定する（round5）。mode==='sequential'はbranchModesマップから
 * キーを削除して表現する（endActionsの「なし」と同じ流儀）。
 */
export function setBranchMode(config: RouteConfig, nodeId: string, mode: BranchMode): RouteConfig {
  const next = new Map(config.branchModes);
  if (mode === 'sequential') next.delete(nodeId);
  else next.set(nodeId, mode);
  return { ...config, branchModes: next };
}

// --- レーン番号・バリアント計算 -------------------------------------------------

/**
 * レーン内の「モード別出エッジ群」（sourceIdごとの出エッジ群のうち、出次数>=2かつ
 * branchModes.get(sourceId)がmatch()を満たすもの）。groupAlternatingOutEdgesの一般化。
 */
function groupModeOutEdges(
  laneEdges: readonly EdgePath[],
  branchModes: ReadonlyMap<string, BranchMode>,
  match: (mode: BranchMode) => boolean,
): Map<string, EdgePath[]> {
  const bySource = new Map<string, EdgePath[]>();
  for (const e of laneEdges) {
    if (e.sourceId == null) continue;
    const list = bySource.get(e.sourceId);
    if (list) list.push(e);
    else bySource.set(e.sourceId, [e]);
  }
  const groups = new Map<string, EdgePath[]>();
  for (const [sourceId, outs] of bySource) {
    const mode = branchModes.get(sourceId);
    if (mode != null && outs.length >= 2 && match(mode)) {
      groups.set(sourceId, outs);
    }
  }
  return groups;
}

function isOnlyMode(mode: BranchMode): mode is { only: string } {
  return typeof mode === 'object' && mode !== null && 'only' in mode;
}

function gcd(a: number, b: number): number {
  let x = a;
  let y = b;
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x;
}

function lcm(a: number, b: number): number {
  return (a / gcd(a, b)) * b;
}

/**
 * レーン候補エッジ（disabled/only除外済み）から、交互分岐のバリアント数V=lcm(k_1..k_m)を求める
 * （上限ALTERNATING_VARIANT_MAXでクランプ）。'alternate'モードのノードのみが対象。
 * qualifyingなノードが無ければ1を返す。
 */
export function countVariants(laneEdges: readonly EdgePath[], branchModes: ReadonlyMap<string, BranchMode>): number {
  const groups = groupModeOutEdges(laneEdges, branchModes, (m) => m === 'alternate');
  if (groups.size === 0) return 1;
  let v = 1;
  let maxGroupSize = 0;
  for (const outs of groups.values()) {
    maxGroupSize = Math.max(maxGroupSize, outs.length);
    // lcmが上限に達したらそれ以上の掛け算は行わない（オーバーフロー・巨大数計算を避ける）。
    // maxGroupSizeの走査自体は全グループぶん続ける（下のMath.maxで単一グループの
    // カバレッジ保証に使うため）。
    if (v < ALTERNATING_VARIANT_MAX) {
      v = lcm(v, outs.length);
    }
  }
  const covered = Math.min(v, ALTERNATING_VARIANT_MAX);
  // レビュー指摘: V < 単一グループの出次数k のとき、v%kが0..k-1の全域を回らず
  // outs[k-1]等の枝がどのバリアントでも選ばれない（永久に走らない）。
  // 単一グループの出次数を下回らせないことで、少なくとも1バリアントで全枝が選ばれることを保証する。
  return Math.max(covered, maxGroupSize);
}

/**
 * 既に確定したbranchChoices（nodeId→通すedgeId）から、走行対象エッジidをlaneEdges順で返す
 * （computeVariantEdgeIdsの中核をモード非依存に一般化）。resolveRouteStateで
 * 「選択なしなら到達できたのに選択の結果到達できなくなった」下流だけを除外する
 * （元々非連結な手動配置エッジは対象外＝常に残る。round3計画の設計判断③を継承）。
 */
export function computeSelectionEdgeIds(
  laneEdges: readonly EdgePath[],
  branchChoices: ReadonlyMap<string, string>,
): string[] {
  if (branchChoices.size === 0) return laneEdges.map((e) => e.id);

  const emptySet = new Set<string>();
  const emptyMap = new Map<string, string>();
  const reachableAll = resolveRouteState(laneEdges, emptySet, emptyMap).activeEdges;
  const reachableChosen = resolveRouteState(laneEdges, emptySet, branchChoices).activeEdges;

  const reachableChosenIds = new Set(reachableChosen.map((e) => e.id));
  const excluded = new Set<string>();
  for (const e of reachableAll) {
    if (!reachableChosenIds.has(e.id)) excluded.add(e.id);
  }

  return laneEdges.filter((e) => !excluded.has(e.id)).map((e) => e.id);
}

/**
 * バリアントv（0..countVariants-1）で走行するエッジidの一覧をlaneEdges順で返す
 * （'alternate'モードのノードのみを対象に、各ノードでouts[v % k_i]を選ぶ）。
 */
export function computeVariantEdgeIds(
  laneEdges: readonly EdgePath[],
  branchModes: ReadonlyMap<string, BranchMode>,
  v: number,
): string[] {
  const groups = groupModeOutEdges(laneEdges, branchModes, (m) => m === 'alternate');
  if (groups.size === 0) return laneEdges.map((e) => e.id);

  const branchChoices = new Map<string, string>();
  for (const [nodeId, outs] of groups) {
    const k = outs.length;
    const chosen = outs[((v % k) + k) % k]!;
    branchChoices.set(nodeId, chosen.id);
  }
  return computeSelectionEdgeIds(laneEdges, branchChoices);
}

/** バリアントvにおける'alternate'ノードの選択（nodeId→edgeId）。buildLaneRuntimesの内部部品 */
function altChoicesForVariant(
  laneEdges: readonly EdgePath[],
  branchModes: ReadonlyMap<string, BranchMode>,
  v: number,
): Map<string, string> {
  const groups = groupModeOutEdges(laneEdges, branchModes, (m) => m === 'alternate');
  const choices = new Map<string, string>();
  for (const [nodeId, outs] of groups) {
    const k = outs.length;
    const chosen = outs[((v % k) + k) % k]!;
    choices.set(nodeId, chosen.id);
  }
  return choices;
}

/**
 * '{ only: edgeId }'モードのノードから、有効な選択（nodeId→edgeId）だけを抽出する（round5）。
 * onlyのedgeIdがそのレーンの当該ノード出エッジに実在しない（陳腐化/別レーン）場合はそのノードを
 * 無効扱いにし、エントリを作らない（resolveRouteStateの無効選択フォールバックと同じ
 * 「黙って全遮断しない」原則。設計判断⑥）。
 */
export function resolveOnlyChoices(
  laneEdges: readonly EdgePath[],
  branchModes: ReadonlyMap<string, BranchMode>,
): Map<string, string> {
  const groups = groupModeOutEdges(laneEdges, branchModes, isOnlyMode);
  const choices = new Map<string, string>();
  for (const [nodeId, outs] of groups) {
    const mode = branchModes.get(nodeId);
    if (!mode || !isOnlyMode(mode)) continue; // 型ガード用（groupModeOutEdgesの結果より必ず真）
    if (outs.some((e) => e.id === mode.only)) {
      choices.set(nodeId, mode.only);
    }
  }
  return choices;
}

/**
 * 'simultaneous'モードのノード群から、並行トラックごとの選択（nodeId→edgeId）一覧を列挙する（round5）。
 * 混合基数（mixed-radix）で組合せをp=0..min(Πk_j, SIMULTANEOUS_RAW_ENUM_MAX)-1まで決定的に列挙し、
 * 結果として走行エッジ集合が同一になる組合せをdedupeしてからSIMULTANEOUS_TRACK_MAXへクランプする。
 * クランプ後も「各同時グループの各枝が最低1トラックで走る」ことを保証する
 * （countVariantsの最大出次数ガードと同じ哲学。設計判断④）。
 * 'simultaneous'ノードが無ければ[空のMap]（トラック1本＝従来どおりのsequential/alternate/only構成）を返す。
 */
export function enumerateTrackChoiceMaps(
  laneEdges: readonly EdgePath[],
  branchModes: ReadonlyMap<string, BranchMode>,
): ReadonlyMap<string, string>[] {
  const groups = groupModeOutEdges(laneEdges, branchModes, (m) => m === 'simultaneous');
  if (groups.size === 0) return [new Map<string, string>()];

  const entries = [...groups.entries()];

  let rawTotal = 1;
  for (const [, outs] of entries) {
    rawTotal *= outs.length;
    if (rawTotal > SIMULTANEOUS_RAW_ENUM_MAX) break; // それ以上の掛け算は無意味（下でクランプする）
  }
  rawTotal = Math.min(rawTotal, SIMULTANEOUS_RAW_ENUM_MAX);

  const rawCombos: Map<string, string>[] = [];
  for (let p = 0; p < rawTotal; p++) {
    let rem = p;
    const combo = new Map<string, string>();
    for (const [nodeId, outs] of entries) {
      const k = outs.length;
      const idx = rem % k;
      rem = Math.floor(rem / k);
      combo.set(nodeId, outs[idx]!.id);
    }
    rawCombos.push(combo);
  }

  // dedupe: 結果の走行エッジ集合（laneEdges順に連結したid列）が同一なら同じトラックとみなす
  // （ネストした同時分岐で上流の選択が下流分岐を到達不能にするケース。設計判断④）
  const seenKeys = new Set<string>();
  const deduped: Map<string, string>[] = [];
  for (const combo of rawCombos) {
    const key = computeSelectionEdgeIds(laneEdges, combo).join('|');
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    deduped.push(combo);
  }

  const clamped = deduped.slice(0, SIMULTANEOUS_TRACK_MAX);

  // 枝カバレッジ保証: クランプ後に一度も選ばれていない枝があれば、それを選ぶ最初のdedup済み
  // トラックを追加する（この保証によりクランプ後のトラック数がSIMULTANEOUS_TRACK_MAXを
  // わずかに超える場合がある。countVariantsの単一グループ最大出次数ガードと同じ設計判断）。
  for (const [nodeId, outs] of entries) {
    for (const out of outs) {
      const covered = clamped.some((m) => m.get(nodeId) === out.id);
      if (covered) continue;
      const candidate = deduped.find((m) => m.get(nodeId) === out.id && !clamped.includes(m));
      if (candidate) clamped.push(candidate);
    }
  }

  return clamped;
}

/**
 * 同時モード（trackCount>1）のトラック走行順を、部分集合への computeTourPlan 再実行で導出する（round5）。
 * レーン順フィルタのままだと合流型（ダイヤモンド）図で「分裂の瞬間に片方が合流点へホップで飛ぶ」
 * アーティファクトが実測されたため（round5計画書の検証結果）。alternateモード（trackCount===1の
 * 既存経路）はこの関数を経由せず、従来どおりレーン順フィルタのまま完全凍結する（回帰リスクゼロ）。
 */
function computeTrackEdgeOrder(laneEdges: readonly EdgePath[], includeIds: readonly string[]): string[] {
  const includeSet = new Set(includeIds);
  const filtered = laneEdges.filter((e) => includeSet.has(e.id));
  return computeTourPlan(filtered).edgeOrder;
}

/**
 * レーン内連番を計算する（候補エッジ=disabled/only除外後をレーン順に走査して1から採番）。
 * 'alternate'・'simultaneous'グループの枝エッジは、最初に登場した位置の番号を全員で共有する
 * （カウンタはグループで1回だけ進む。round5でsimultaneousも対象に拡張）。disabledエッジ
 * （laneEdgesに含まれない）はこのマップに現れない＝呼び出し側は「-」等で表示すればよい。
 */
export function computeLaneNumbering(
  laneEdges: readonly EdgePath[],
  branchModes: ReadonlyMap<string, BranchMode>,
): Map<string, number> {
  const groups = groupModeOutEdges(laneEdges, branchModes, (m) => m === 'alternate' || m === 'simultaneous');
  const numbering = new Map<string, number>();
  const groupNumberBySource = new Map<string, number>();
  let counter = 0;

  for (const e of laneEdges) {
    const isGroupMember = e.sourceId != null && groups.has(e.sourceId);
    if (isGroupMember) {
      const sourceId = e.sourceId!;
      const existing = groupNumberBySource.get(sourceId);
      if (existing != null) {
        numbering.set(e.id, existing);
        continue;
      }
      counter += 1;
      groupNumberBySource.set(sourceId, counter);
      numbering.set(e.id, counter);
    } else {
      counter += 1;
      numbering.set(e.id, counter);
    }
  }
  return numbering;
}

// --- Timeline連結・等長化 ---------------------------------------------------------

/** 全セグメントのt0/t1をoffset分ずらした新しいセグメントを返す */
function shiftSegment(seg: TimelineSegment, offset: number): TimelineSegment {
  return { ...seg, t0: seg.t0 + offset, t1: seg.t1 + offset };
}

/**
 * 複数のTimelineを時間オフセットして連結する（交互分岐のバリアント連結。round3計画§2）。
 * 各バリアントの末尾finaleはそのまま維持され、totalDurationは各要素の合計になる。
 */
export function concatTimelines(timelines: readonly Timeline[]): Timeline {
  const segments: TimelineSegment[] = [];
  let offset = 0;
  for (const tl of timelines) {
    for (const seg of tl.segments) segments.push(shiftSegment(seg, offset));
    offset += tl.totalDuration;
  }
  return { segments, totalDuration: offset };
}

/** 全セグメントのt0/t1をfactor倍したセグメントを返す */
function scaleSegment(seg: TimelineSegment, factor: number): TimelineSegment {
  return { ...seg, t0: seg.t0 * factor, t1: seg.t1 * factor };
}

/**
 * レーン速度（round4）: 全セグメントのt0/t1/totalDurationをfactor倍した新しいTimelineを返す
 * （edge/pause/action/finale/idleを問わず一様スケール。「そのレーン全体がfactor倍速の世界で動く」
 * 仕様のため、actorオフセット分散・バリアント連結・finaleリズムが相似形で保たれる）。
 * factorが0以下・非有限（NaN/Infinity）の場合は安全側でtimelineをそのまま返す（no-op）。
 */
export function scaleTimeline(timeline: Timeline, factor: number): Timeline {
  if (!Number.isFinite(factor) || factor <= 0) return timeline;
  const segments = timeline.segments.map((seg) => scaleSegment(seg, factor));
  return { segments, totalDuration: timeline.totalDuration * factor };
}

/** segmentsを終端から遡り、最初に見つかった有効座標を返す（全セグメントがfinale等なら原点） */
function lastValidPoint(segments: readonly TimelineSegment[]): Pt {
  for (let i = segments.length - 1; i >= 0; i--) {
    const p = segmentEndPoint(segments[i]!);
    if (p) return p;
  }
  return { x: 0, y: 0 };
}

/**
 * トラック等長化のための待機区間を末尾へ追加する（round5。同時モードの短いトラックを
 * 最長トラックへ揃える）。target<=timeline.totalDurationならno-op。追加するIdleSegmentの
 * atは「最後の有効座標」（=finale静止位置と同一点。lastValidPointで後方走査して求める）。
 */
export function padTimeline(timeline: Timeline, targetDuration: number): Timeline {
  if (targetDuration <= timeline.totalDuration) return timeline;
  const at = lastValidPoint(timeline.segments);
  const idleSeg: IdleSegment = { kind: 'idle', at, t0: timeline.totalDuration, t1: targetDuration };
  return { segments: [...timeline.segments, idleSeg], totalDuration: targetDuration };
}

// --- レーンランタイム構築 ---------------------------------------------------------

export interface LaneRuntime {
  lane: LaneDef;
  /** disabled/ノード除外 除外後・レーン順の候補エッジ（UI番号・only解決の基礎） */
  candidateEdges: EdgePath[];
  /** candidateEdgesから'only'モードの非選択枝とその専属下流を除いた集合（番号・Timeline構築に使う） */
  runnableEdges: EdgePath[];
  numbering: Map<string, number>;
  /** 直列（交互）バリアント数 */
  variantCount: number;
  /**
   * 最終トラック数（=timelines.length）。同時モードの並行トラック数（dedupe/クランプ/枝カバレッジ
   * 保証後）に、round7のラウンドロビン分割（交互×actorCount>1で1バリアント=1トラックに展開）が
   * 掛け合わさった結果の本数。ラウンドロビンが発生しない構成（actorCount===1、または交互ノードが
   * 無い/1本しか出エッジが無い）では、従来どおり同時モードのトラック数のみを表す。
   */
  trackCount: number;
  /**
   * trackCount本のTimeline。round7以前は各々がvariantCount本のバリアントを連結したものだったが、
   * ラウンドロビン分割時はトラックごとに単一バリアントのTimelineになる（trackActorOffsetsを参照）。
   * いずれも等長パディング＋1/speedスケール焼き込み済み。
   */
  timelines: Timeline[];
  /**
   * レーンの実効トラフィック数（round14）。`lane.actorCount ?? config.defaultActorCount`の解決結果
   * （buildLaneRuntimesの1箇所のみで解決する。characterId解決がresolveLaneCharacterの1箇所に
   * 一元化されているのと同じ哲学）。消費側（プレビュー・GIF・サイドバー表示）は必ずこの値を読む。
   */
  effectiveActorCount: number;
  /**
   * timelines[k]に対応するactor位相オフセット列（round7。秒・pad/speedスケール適用後の最終時間軸）。
   * - `null`: 従来経路。sceneAtがactorCountから`t - i*totalDuration/actorCount`で等間隔計算する
   *   （順番モード・交互モードでactorCount===1のときの周回ごとの枝切替はこちら）。
   * - 配列: ラウンドロビン経路。`actors[j]`は位相`t - trackActorOffsets[k][j]`のActorStateになる
   *   （交互ノード×actorCount>1で「1体ずつ交互に別の枝へ」を実現する。lanes.ts内で事前計算する）。
   */
  trackActorOffsets: (readonly number[] | null)[];
}

/**
 * RouteConfigからレーンごとのランタイム（候補エッジ・番号・バリアント/トラック数・Timeline群）を
 * 構築する（round3。round4でpreservePlayhead対応、round5で分岐4モード対応）。
 * 安全網（未所属エッジ回収・陳腐化id無視）はresolveEffectiveLanesが担う。
 * 分岐が無い（全ノードsequential）レーンはvariantCount=1・trackCount=1で、
 * Timelineは通常のbuildTimeline呼び出しと完全に一致する（回帰保証）。
 */
export function buildLaneRuntimes(edges: readonly EdgePath[], config: RouteConfig): LaneRuntime[] {
  const effectiveLanes = resolveEffectiveLanes(edges, config);
  if (effectiveLanes.length === 0) return [];

  const edgesById = new Map(edges.map((e) => [e.id, e] as const));

  return effectiveLanes.map((lane) => {
    // round14: 実効トラフィック数の唯一の解決点。null（上書きなし）はヘッダの全体既定値に追従する。
    const effectiveActorCount = lane.actorCount ?? config.defaultActorCount;

    const candidateEdges: EdgePath[] = [];
    for (const id of lane.edgeIds) {
      if (config.disabledEdgeIds.has(id)) continue;
      const e = edgesById.get(id);
      if (!e) continue;
      // round4 機能A: ノード除外由来の実効通行禁止（disabledEdgeIdsとは独立集合。
      // edgeTouchesExcludedNodeで判定を一元化する）
      if (edgeTouchesExcludedNode(e, config.excludedNodeIds)) continue;
      candidateEdges.push(e);
    }

    // round5: '{ only: edgeId }' の非選択枝とその専属下流を候補から除いたrunnableEdgesを求める。
    // onlyChoicesが空（onlyモードのノードが無い）なら、resolveRouteStateを呼ぶまでもなく
    // candidateEdgesそのまま＝従来と完全に同じ集合・同じ順序になる（回帰ゼロ）。
    const onlyChoices = resolveOnlyChoices(candidateEdges, config.branchModes);
    const runnableEdges =
      onlyChoices.size === 0
        ? candidateEdges
        : resolveRouteState(candidateEdges, new Set<string>(), onlyChoices).activeEdges;

    const numbering = computeLaneNumbering(runnableEdges, config.branchModes);
    const variantCount = countVariants(runnableEdges, config.branchModes);
    const trackChoiceMaps = enumerateTrackChoiceMaps(runnableEdges, config.branchModes);
    // 同時モード由来のトラック数（round5から不変の値）。edgeOrder導出規則の凍結判定にのみ使う
    // （LaneRuntime.trackCountはround7でラウンドロビン分割後の最終本数を表すよう再定義したため、
    // ここではsimTrackCountという別名で従来の判定基準を保持する）。
    const simTrackCount = trackChoiceMaps.length;

    /**
     * バリアントv本の単体Timeline（同時トラックsimChoices固定）を構築する（round5から不変のロジック。
     * round7でラウンドロビン分割・従来の直列連結の両方から共有部品として呼べるよう関数化した）。
     * edgeOrder規則: simTrackCount>1（同時モードが実在するレーン）のみcomputeTrackEdgeOrderで
     * 部分集合へのcomputeTourPlan再実行を行う（設計判断②）。simTrackCount===1（従来の
     * sequential/alternate/only構成）はレーン順フィルタのまま完全凍結し、回帰リスクをゼロにする。
     */
    const buildVariantTimeline = (simChoices: ReadonlyMap<string, string>, v: number): Timeline => {
      const altChoices = altChoicesForVariant(runnableEdges, config.branchModes, v);
      const combinedChoices = new Map<string, string>([...onlyChoices, ...altChoices, ...simChoices]);
      const selectionIds = computeSelectionEdgeIds(runnableEdges, combinedChoices);
      const edgeOrder = simTrackCount > 1 ? computeTrackEdgeOrder(runnableEdges, selectionIds) : selectionIds;
      const tourPlan = { version: 2, edgeOrder };
      return buildTimeline(runnableEdges, tourPlan, { endActions: config.endActions });
    };

    // round7: 交互(alternate)×複数体(actorCount>1)は「1体ずつ交互に別の枝へ振り分ける」
    // ラウンドロビン方式にする。バリアントv本それぞれを連結ではなく並行トラックとして展開し、
    // actor i (0-indexed) をトラック (i mod usedVariantCount) へ割り当てる（ALBのround robinと
    // 同じイメージ）。N=1のときはラウンドロビンだと永遠に同じ枝に固定され「交互」の意味を失うため、
    // 従来どおりバリアント直列連結（周回ごとに枝が切り替わる）のままにする（設計判断）。
    const roundRobin = variantCount > 1 && effectiveActorCount > 1;
    // N<Vの縮退: 枝V本に対しトラフィックN体しかない場合、使用バリアントはmin(V,N)本になり、
    // 余った枝には永続的にトラフィックが流れない（静的割当の本質的制約。実ALBもターゲット数>
    // 同時フロー数なら同様）。
    const usedVariantCount = roundRobin ? Math.min(variantCount, effectiveActorCount) : variantCount;

    const rawTracks: { timeline: Timeline; variantIndex: number | null }[] = [];
    for (const simChoices of trackChoiceMaps) {
      if (roundRobin) {
        for (let v = 0; v < usedVariantCount; v++) {
          rawTracks.push({ timeline: buildVariantTimeline(simChoices, v), variantIndex: v });
        }
      } else {
        const variantTimelines: Timeline[] = [];
        for (let v = 0; v < variantCount; v++) {
          variantTimelines.push(buildVariantTimeline(simChoices, v));
        }
        rawTracks.push({ timeline: concatTimelines(variantTimelines), variantIndex: null });
      }
    }

    // round5: 最長トラックに合わせてidleパディングし、全トラックを等長化する
    // （個別ループは周回ごとに位相がずれ「合流→分裂」の再現性が壊れるため不採用。設計判断③）。
    const maxDuration = rawTracks.reduce((max, tr) => Math.max(max, tr.timeline.totalDuration), 0);
    // round4: レーン速度をタイムラインへ焼き込む（factor=1/speed。scene.ts等は無変更で追従する）
    const timelines = rawTracks.map((tr) => scaleTimeline(padTimeline(tr.timeline, maxDuration), 1 / lane.speed));
    const trackCount = timelines.length;

    // round7: ラウンドロビン割当のactor位相オフセットを、パディング＋速度適用後の最終時間軸Tで
    // 計算する（sceneAt内でV/Nから導出せず、由来（交互かどうか）を知らないまま消費できるようにする
    // ための事前計算。設計判断）。トラックvariantIndex=vは actor i=v, v+usedVariantCount,
    // v+2*usedVariantCount, ... を担当し、位相は i*T/N（N=lane.actorCount）。
    // variantIndex===null（従来の直列連結トラック）はnullを返し、sceneAt側の従来経路
    // （actorCountからの等間隔計算）へフォールバックする。
    const T = timelines[0]?.totalDuration ?? 0;
    const N = effectiveActorCount;
    const trackActorOffsets: (readonly number[] | null)[] = rawTracks.map((tr) => {
      if (tr.variantIndex == null) return null;
      const offsets: number[] = [];
      for (let i = tr.variantIndex; i < N; i += usedVariantCount) offsets.push((i * T) / N);
      return offsets;
    });

    return {
      lane,
      candidateEdges,
      runnableEdges,
      numbering,
      variantCount,
      trackCount,
      timelines,
      effectiveActorCount,
      trackActorOffsets,
    };
  });
}

/**
 * いずれかのモードが「実効する」ノード集合（round4のcomputeEffectiveAlternatingNodesを
 * round5で全モード共通の名前へ改名。ロジックは同一）を、レーンランタイムのcandidateEdgesから
 * 求める（いずれかのレーンで同一sourceの候補エッジが2本以上あるノード）。disabled/除外ノードを
 * 反映済みのcandidateEdgesベースのため、branchModesの設定有無に関わらず「今モードを変えたら
 * 効果が出るか」の判定に使える。サイドバーのヒント判定とノードポップオーバーのbranchEffectiveの
 * 共通の真実源にする。
 */
export function computeEffectiveBranchNodes(runtimes: readonly LaneRuntime[]): Set<string> {
  const result = new Set<string>();
  for (const rt of runtimes) {
    const bySource = new Map<string, number>();
    for (const e of rt.candidateEdges) {
      if (e.sourceId == null) continue;
      bySource.set(e.sourceId, (bySource.get(e.sourceId) ?? 0) + 1);
    }
    for (const [sourceId, count] of bySource) {
      if (count >= 2) result.add(sourceId);
    }
  }
  return result;
}

// --- round5補足: ノード選択⇔レーン連動 ---------------------------------------------

/**
 * nodeIdに接続するエッジ（source/targetの一致）を1本以上含むレーンのid集合を、
 * レーン定義順で返す（round5補足計画）。判定は「構造的所属」（lane.edgeIdsベース。
 * disabled/ノード除外/分岐で停止中かは問わない）にする。理由: 編集UIの目的は
 * 「このノードに関係する設定を触る」ことであり、実効走行状態で編集口が消えると
 * 除外解除の導線が失われるため。サイドバーのレーンハイライトとNodePopoverの
 * 接続レーン編集ブロックが同じ集合を見るための共通の真実源にする。
 * 陳腐化edgeId（edgesに実体が無いid）は無視する。
 */
export function lanesTouchingNode(
  edges: readonly EdgePath[],
  lanes: readonly LaneDef[],
  nodeId: string,
): string[] {
  const edgesById = new Map(edges.map((e) => [e.id, e] as const));
  const result: string[] = [];
  for (const lane of lanes) {
    const touches = lane.edgeIds.some((edgeId) => {
      const edge = edgesById.get(edgeId);
      if (!edge) return false;
      return edge.sourceId === nodeId || edge.targetId === nodeId;
    });
    if (touches) result.push(lane.id);
  }
  return result;
}
