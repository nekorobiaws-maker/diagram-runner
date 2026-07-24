// レーン速度select・トラフィックステッパー・終了アクションselect/アイコンピッカーの共有ビルダー
// （round5補足 機能Y→round7でEND_ACTION_OPTIONS/createEndActionSelectを追加→round16で
// createEndActionPicker(アイコングリッド)を追加）。
// RoutePanelのレーン設定行/エッジ行とNodePopoverのトラフィック行の両方が同じ実装を使うことで、
// フォールバックoption生成・min/max無効化・aria-labelの挙動・選択肢ラベルを単一実装で一致させる
// （重複コピペによる将来の仕様乖離を防ぐ）。

import { LANE_SPEED_OPTIONS, TRAFFIC_COUNT_MAX, TRAFFIC_COUNT_MIN } from '../core/constants.ts';
import type { EdgeEndAction } from '../core/types.ts';
import { el } from './dom.ts';

/**
 * アクションの選択肢（真実源）。routePanel.ts/nodePopover.ts共通。
 * round: 'exit'（終了）を追加。他の6種と違い演出を持たず、設定されたエッジを走り終えた
 * トラックはそこでタイムラインが打ち切られる特殊値（src/core/buildTimeline.ts参照）。
 */
export const END_ACTION_OPTIONS: { value: EdgeEndAction | ''; label: string }[] = [
  { value: '', label: 'なし' },
  { value: 'write', label: '書き込み' },
  { value: 'defeat', label: 'やられる' },
  { value: 'search', label: '検索' },
  { value: 'signal', label: '通信' },
  { value: 'wait', label: '待機' },
  { value: 'joy', label: '喜び' },
  { value: 'exit', label: '終了' },
];

/**
 * 終了アクションのアイコン（round16: EdgePopoverのアイコン選択式UI用）。
 * render/effects.tsの各演出の絵柄（書類+鉛筆／星が周回／虫眼鏡／電波扇形／…吹き出し／星の瞬き）
 * に対応する絵文字を選定した（真実源はEND_ACTION_OPTIONS。ラベルはそこから引き継ぎ、
 * アイコンだけをここに追加するマップとして持つ＝表示揺れ防止の既存方針を踏襲）。
 */
const END_ACTION_ICONS: Record<EdgeEndAction, string> = {
  write: '📝',
  defeat: '💫',
  search: '🔍',
  signal: '📶',
  wait: '💬',
  joy: '✨',
  exit: '🏁',
};
/** 「なし」タイル用の記号（絵文字ではなくダッシュ。他アクションと視覚的に区別する） */
const NONE_ACTION_ICON = '－';

export interface EndActionIconOption {
  value: EdgeEndAction | '';
  label: string;
  icon: string;
}

/** END_ACTION_OPTIONSにアイコンを合成した一覧（アイコンピッカー用）。 */
export const END_ACTION_ICON_OPTIONS: readonly EndActionIconOption[] = END_ACTION_OPTIONS.map((opt) => ({
  ...opt,
  icon: opt.value === '' ? NONE_ACTION_ICON : END_ACTION_ICONS[opt.value],
}));

/**
 * 終了アクションの略記（round10: サイドバーの1行化エッジ行チップ用）。
 * END_ACTION_OPTIONSのラベル先頭1文字を真実源として導出する（「書き込み」→「書」等。
 * 表示揺れ防止のため、チップ用の略記を別途ハードコードしない）。
 */
export interface EndActionAbbreviation {
  /** チップに表示する1文字（例:「書」） */
  abbr: string;
  /** チップのtitle/aria-labelに使うフルラベル（例:「書き込み」） */
  label: string;
}
export const END_ACTION_ABBREVIATIONS: ReadonlyMap<EdgeEndAction, EndActionAbbreviation> = new Map(
  END_ACTION_OPTIONS.filter((opt): opt is { value: EdgeEndAction; label: string } => opt.value !== '').map(
    (opt) => [opt.value, { abbr: opt.label.slice(0, 1), label: opt.label }] as const,
  ),
);

/**
 * 終了アクションselect（round7でRoutePanel/NodePopover共通化）。
 * contextLabelはaria-label用の文脈（例:「〈エッジ名〉の終了アクション」）をそのまま渡す。
 */
export function createEndActionSelect(
  ariaLabel: string,
  current: EdgeEndAction | null,
  onChange: (action: EdgeEndAction | null) => void,
): HTMLSelectElement {
  const select = el('select', {
    className: 'dr-route-edge-action-select',
    attrs: { 'aria-label': ariaLabel },
  });
  for (const opt of END_ACTION_OPTIONS) {
    select.append(el('option', { text: opt.label, attrs: { value: opt.value } }));
  }
  select.value = current ?? '';
  select.addEventListener('change', () => {
    const v = select.value;
    onChange(v === '' ? null : (v as EdgeEndAction));
  });
  return select;
}

/**
 * 終了アクションのアイコン選択式ピッカー（round16: EdgePopover専用の新設UI）。
 * `<select>`のプルダウンではなく、アイコン+ラベルのタイルをグリッド状に並べて1つ選ぶ形式。
 * CharTileList（ui/charTile.ts）と同じ「role=group + aria-pressedボタン列」の流儀に揃える。
 * RoutePanel/NodePopoverは行がコンパクトな一覧のため`createEndActionSelect`のままとし
 * （ユーザー指示: 「エッジ側が主目的」「無理に広げなくてもよい」）、こちらはEdgePopoverからのみ呼ぶ。
 * applyData()のたびに丸ごとreplaceChildren()する既存パターンに合わせ、状態を持たない
 * 使い切りのDOMツリーを毎回生成する（createEndActionSelectと同じ設計）。
 */
export function createEndActionPicker(
  ariaLabel: string,
  current: EdgeEndAction | null,
  onChange: (action: EdgeEndAction | null) => void,
): HTMLDivElement {
  const root = el('div', {
    className: 'dr-end-action-picker',
    attrs: { role: 'group', 'aria-label': ariaLabel },
  });
  for (const opt of END_ACTION_ICON_OPTIONS) {
    const value: EdgeEndAction | null = opt.value === '' ? null : opt.value;
    const isActive = value === current;
    const tile = el('button', {
      className: isActive ? 'dr-end-action-tile dr-end-action-tile-active' : 'dr-end-action-tile',
      attrs: {
        type: 'button',
        title: opt.label,
        'aria-label': `${ariaLabel}: ${opt.label}${isActive ? '（選択中）' : ''}`,
        'aria-pressed': String(isActive),
      },
    });
    const iconEl = el('span', {
      className: 'dr-end-action-tile-icon',
      text: opt.icon,
      attrs: { 'aria-hidden': 'true' },
    });
    const labelEl = el('span', { className: 'dr-end-action-tile-label', text: opt.label });
    tile.append(iconEl, labelEl);
    tile.addEventListener('click', () => onChange(value));
    root.append(tile);
  }
  return root;
}

/**
 * レーン速度select（LANE_SPEED_OPTIONS＋保存値が選択肢に無い場合のフォールバックoption込み）。
 * routePanel.tsの旧renderLaneSettingsRowの速度select生成ロジックの移設。
 */
export function createLaneSpeedSelect(
  laneName: string,
  current: number,
  onChange: (speed: number) => void,
): HTMLSelectElement {
  const select = el('select', {
    className: 'dr-lane-speed-select',
    attrs: { 'aria-label': `${laneName}の速度（コンテンツ速度。GIFにも反映されます）` },
  });
  for (const opt of LANE_SPEED_OPTIONS) {
    select.append(el('option', { text: `${opt}x`, attrs: { value: String(opt) } }));
  }
  // 保存済みのspeedがLANE_SPEED_OPTIONSに無い値（過去互換等）でも表示できるよう、
  // 該当する<option>が無ければその場で追加する
  if (!LANE_SPEED_OPTIONS.some((opt) => opt === current)) {
    select.append(el('option', { text: `${current}x`, attrs: { value: String(current) } }));
  }
  select.value = String(current);
  select.addEventListener('change', () => onChange(Number(select.value)));
  return select;
}

/**
 * createTrafficStepperの戻り値（round14レビュー修正: フォーカス喪失対策）。
 * root＝従来どおりの`<div role="group">`（既存呼び出し側はrootだけ使えば互換維持）に加え、
 * 値表示要素(valueEl)と±ボタン(decBtn/incBtn)への参照を返すことで、呼び出し側が
 * 「初回のみ生成し、以降は値・disabledだけ差分更新する」ことを可能にする
 * （構造を再生成するとフォーカス中のボタンが破棄されてしまうため）。
 */
export interface TrafficStepperHandle {
  root: HTMLDivElement;
  valueEl: HTMLSpanElement;
  decBtn: HTMLButtonElement;
  incBtn: HTMLButtonElement;
}

/**
 * トラフィック数ステッパー（TRAFFIC_COUNT_MIN/MAXでの±ボタン無効化込み）。
 * routePanel.tsの旧renderLaneSettingsRowのステッパー生成ロジックの移設。
 * round14: 第1引数をラベル文字列そのものへ一般化（ヘッダの「全体のキャラ数」ステッパーとの共有のため）。
 * 既存呼び出し側は `` `${lane.def.name}のトラフィック数` `` を渡すことで、aria文字列は完全互換のまま。
 */
export function createTrafficStepper(
  label: string,
  current: number,
  onChange: (count: number) => void,
): TrafficStepperHandle {
  const stepper = el('div', {
    className: 'dr-lane-stepper',
    attrs: { role: 'group', 'aria-label': label },
  });
  const decBtn = el('button', {
    className: 'dr-lane-stepper-btn',
    text: '−',
    attrs: { type: 'button', 'aria-label': `${label}を減らす` },
  });
  const countText = el('span', { className: 'dr-lane-stepper-value', text: String(current) });
  // round14レビュー修正: クリック時は`current`パラメータ（生成時点のスナップショット）ではなく
  // countText.textContent（表示中の最新値）から差分計算する。呼び出し側（main.tsのヘッダ
  // ステッパー）がDOM構造を再生成せず値のtextContentだけを差分更新する運用に切り替えたため、
  // 生成時点のcurrentを閉じ込めたままだと2回目以降のクリックが古い値基準になってしまうのを防ぐ
  // （routePanel.ts側は毎回丸ごと再生成しているため、この変更による挙動差は生じない）。
  const readCurrent = (): number => Number(countText.textContent);
  decBtn.disabled = current <= TRAFFIC_COUNT_MIN;
  decBtn.addEventListener('click', () => onChange(readCurrent() - 1));

  const incBtn = el('button', {
    className: 'dr-lane-stepper-btn',
    text: '＋',
    attrs: { type: 'button', 'aria-label': `${label}を増やす` },
  });
  incBtn.disabled = current >= TRAFFIC_COUNT_MAX;
  incBtn.addEventListener('click', () => onChange(readCurrent() + 1));

  stepper.append(decBtn, countText, incBtn);
  return { root: stepper, valueEl: countText, decBtn, incBtn };
}
