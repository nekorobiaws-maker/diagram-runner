// レーン速度select・トラフィックステッパー・終了アクションselectの共有ビルダー
// （round5補足 機能Y→round7でEND_ACTION_OPTIONS/createEndActionSelectを追加）。
// RoutePanelのレーン設定行/エッジ行とNodePopoverのトラフィック行の両方が同じ実装を使うことで、
// フォールバックoption生成・min/max無効化・aria-labelの挙動・選択肢ラベルを単一実装で一致させる
// （重複コピペによる将来の仕様乖離を防ぐ）。

import { LANE_SPEED_OPTIONS, TRAFFIC_COUNT_MAX, TRAFFIC_COUNT_MIN } from '../core/constants.ts';
import type { EdgeEndAction } from '../core/types.ts';
import { el } from './dom.ts';

/** 終了アクションの選択肢（真実源）。routePanel.ts/nodePopover.ts共通 */
export const END_ACTION_OPTIONS: { value: EdgeEndAction | ''; label: string }[] = [
  { value: '', label: 'なし' },
  { value: 'write', label: '書き込み' },
  { value: 'defeat', label: 'やられる' },
  { value: 'search', label: '検索' },
  { value: 'signal', label: '通信' },
  { value: 'wait', label: '待機' },
  { value: 'joy', label: '喜び' },
];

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
