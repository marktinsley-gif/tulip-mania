// Words for the screen: player names, the ledger of events, prompts.
// Pure functions, so they can be tested without a browser.

import { cardLabel, suitOf, SUIT_NAMES, SUIT_SINGULAR, SUIT_SYMBOLS } from '../engine/cards.js';
import { buyChoiceCount, followRequired, scorePosition } from '../engine/game.js';
import { POWERS, powerForSuit, powerTitle, targetScore } from '../engine/rules.js';

export const ORDINALS = ['1st', '2nd', '3rd', '4th'];

/** "You" for the person at the screen, otherwise the player's name. */
export function who(state, seat, you) {
  return seat === you ? 'You' : state.players[seat].name;
}

/** Possessive: "Your" / "Griet's". */
export function whose(state, seat, you) {
  return seat === you ? 'Your' : `${state.players[seat].name}'s`;
}

export function suitText(suit) {
  return suit === null || suit === undefined ? 'no trumps' : `${SUIT_SYMBOLS[suit]} ${SUIT_NAMES[suit]}`;
}

export function trumpText(trump) {
  return trump === null || trump === undefined ? 'No trumps' : `${SUIT_SYMBOLS[trump]} ${capital(SUIT_NAMES[trump])}`;
}

export function capital(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Who can buy each market slot, lowest card first. */
export function marketSlotLabels(marketSize) {
  return Array.from({ length: marketSize }, (_, i) => {
    if (i === 0) return 'Anyone';
    const k = marketSize - i; // positions 1..k may take it
    return k === 1 ? 'Leader only' : `Top ${k}`;
  });
}

/**
 * One ledger line for an event, or null for events that need no line.
 * @returns {{ text: string, kind: string } | null}
 */
export function describeEvent(e, state, you) {
  const W = (seat) => who(state, seat, you);
  const their = (seat) => (seat === you ? 'your' : 'their');
  switch (e.type) {
    case 'gameStart':
      return {
        kind: 'info',
        text:
          (e.trump === null ? 'Trading opens with no trumps.' : `Trading opens. ${capital(SUIT_NAMES[e.trump])} are trumps.`) +
          ` ${W(e.leader)} lead${e.leader === you ? '' : 's'} the first day.`,
      };
    case 'play':
      return { kind: 'play', text: `${W(e.player)} played ${cardLabel(e.card)}.` };
    case 'score':
      return {
        kind: 'win',
        text: `${W(e.player)} won the day: +${e.points}${e.streak > 1 ? ` (a streak of ${e.streak})` : ''}.`,
      };
    case 'power': {
      const suit = SUIT_SINGULAR[suitOf(e.card)];
      const base = `${W(e.player)} came 2nd with a ${suit}`;
      switch (e.power) {
        case POWERS.BANK:
          return { kind: 'power', text: `${base} and banked ${state.rules.bankPoints}.` };
        case POWERS.LEAD:
          return { kind: 'power', text: `${base} and will open trading next.` };
        case POWERS.TRUMPS:
          return { kind: 'power', text: `${base} and sets the fashion (chooses trumps).` };
        case POWERS.RECALL:
          return { kind: 'power', text: `${base} and may replant a bulb from ${their(e.player)} discard pile.` };
        default:
          return { kind: 'power', text: `${base}.` };
      }
    }
    case 'trumpChange':
      return {
        kind: 'power',
        text: e.from === e.to ? `${W(e.player)} kept ${SUIT_NAMES[e.to]} as trumps.` : `${W(e.player)} made ${SUIT_NAMES[e.to]} trumps.`,
      };
    case 'recall':
      return {
        kind: 'power',
        text: e.card === null ? `${W(e.player)} chose not to replant.` : `${W(e.player)} replanted ${cardLabel(e.card)} into ${their(e.player)} hand.`,
      };
    case 'buy': {
      const refill = e.refill === null ? '' : ` ${cardLabel(e.refill)} came to market.`;
      if (e.reason === 'rescue') return { kind: 'buy', text: `${W(e.player)} took ${cardLabel(e.card)} as a fresh start.${refill}` };
      return { kind: 'buy', text: `${W(e.player)} came 3rd and bought ${cardLabel(e.card)}.${refill}` };
    }
    case 'rot': {
      if (e.chosen) return { kind: 'rot', text: `${W(e.player)} came last and let ${their(e.player)} ${cardLabel(e.card)} rot.` };
      const lead = e.place === 3 ? `${W(e.player)} came 3rd with nothing left to buy` : `${W(e.player)} came last`;
      return {
        kind: 'rot',
        text: `${lead}: ${their(e.player)} ${cardLabel(e.card)} rotted.${e.emptied ? ` That was ${their(e.player)} last bulb.` : ''}`,
      };
    }
    case 'keep':
      return {
        kind: 'rot',
        text: e.forced
          ? `${W(e.player)} came last but kept ${their(e.player)} ${cardLabel(e.card)}: ${e.player === you ? 'your' : 'their'} last bulb never rots.`
          : `${W(e.player)} came last and kept ${their(e.player)} ${cardLabel(e.card)}.`,
      };
    case 'noBuy':
      return { kind: 'buy', text: `${W(e.player)} came 3rd, but the market is empty.` };
    case 'reshuffle':
      return { kind: 'info', text: `${W(e.player)} gathered ${e.count} bulb${e.count === 1 ? '' : 's'} into a new hand.` };
    case 'followStart':
      return { kind: 'power', text: `Someone has ${e.points} points: from now on, everyone must follow suit if they can.` };
    case 'marketEmpty':
      return { kind: 'crash', text: 'The market deck is empty. The crash comes at the end of this day.' };
    case 'marketDeckEmpty':
      return { kind: 'crash', text: `The market deck is empty. No new bulbs will come to market; ${e.faceUp} are left to sell.` };
    case 'marketGone':
      return {
        kind: 'crash',
        text:
          state.rules.endCondition === 'targetScore'
            ? 'The last bulb has been sold. From now on 3rd place gets nothing.'
            : "The last bulb has been sold. From now on 3rd place's bulb rots too, and the crash comes when someone runs out of bulbs.",
      };
    case 'gameOver': {
      const list = listNames(e.winners.map(W));
      const ran =
        e.reason === 'deckEmpty' && e.emptied?.length
          ? `${listNames(e.emptied.map(W))} ran out of bulbs. `
          : e.reason === 'target'
            ? `The target of ${targetScore(state.rules)} points was reached. `
            : '';
      return { kind: 'crash', text: `The crash! ${ran}${list} ${e.winners.length === 1 ? 'won' : 'shared the win'} with ${e.scores[e.winners[0]]} points.` };
    }
    default:
      return null;
  }
}

function listNames(names) {
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** Why the game ended, in one sentence. */
export function endReasonText(state, you) {
  const r = state.result;
  if (!r) return '';
  if (r.reason === 'target') {
    const reached = state.players.map((p, i) => (p.score >= targetScore(state.rules) ? i : -1)).filter((i) => i >= 0);
    const names = listNames(reached.map((i) => who(state, i, you)));
    return `${names} reached ${targetScore(state.rules)} points after ${r.tricks} trading days.`;
  }
  if (r.reason === 'deckEmpty' && r.emptied?.length) {
    const names = listNames(r.emptied.map((i) => who(state, i, you)));
    return `${names} ran out of bulbs after ${r.tricks} trading days.`;
  }
  return `The market ran dry after ${r.tricks} trading days.`;
}

/** Group the log into trading days for the ledger. */
export function ledgerDays(state, you) {
  const days = [{ day: 0, lines: [] }];
  for (const e of state.log) {
    if (e.type === 'trickStart') {
      days.push({ day: e.trick, lines: [] });
      continue;
    }
    const line = describeEvent(e, state, you);
    if (line) days.at(-1).lines.push(line);
  }
  return days.filter((d) => d.lines.length > 0);
}

/** The instruction shown to the person whose decision is pending. */
export function promptFor(state, you) {
  const p = state.pending;
  if (!p || p.player !== you) return null;
  switch (p.type) {
    case 'play': {
      const led = state.trick.ledSuit;
      if (led === null) return { title: 'Your lead', detail: 'Play any card to open the day.' };
      const canFollow = state.players[you].hand.some((c) => suitOf(c) === led);
      if (canFollow && followRequired(state)) return { title: 'Your turn', detail: `Follow ${SUIT_NAMES[led]}.` };
      if (canFollow) {
        const warn = state.rules.trumpsNeedVoid && state.trump !== null && led !== state.trump ? ` A trump only wins if you have no ${SUIT_NAMES[led]}.` : '';
        const later = (state.rules.followFrom ?? 0) > 0 ? ` Once anyone has ${state.rules.followFrom} points, you must follow suit.` : '';
        return { title: 'Your turn', detail: `Play any card.${warn}${later}` };
      }
      return { title: 'Your turn', detail: `You have no ${SUIT_NAMES[led]}, so you may play any card.` };
    }
    case 'chooseTrump':
      return { title: 'Set the fashion', detail: `You came 2nd${secondSuit(state)}. Choose the trump suit.` };
    case 'recall':
      return {
        title: 'Replant a bulb',
        detail: `You came 2nd${secondSuit(state)}. Take a card from your discard pile back into your hand${p.optional ? ', or keep things as they are' : ''}.`,
      };
    case 'rot':
      return {
        title: 'Let it rot?',
        detail: `You came last with ${cardLabel(p.card)}. Let it rot to leave your deck for good, or keep it.`,
      };
    case 'buy': {
      if (p.reason === 'rescue') {
        return { title: 'A fresh start', detail: `Your last bulb rotted. Take ${p.choices.length === 1 ? 'the cheapest' : 'any'} market card.` };
      }
      const pos = scorePosition(state, you);
      const k = buyChoiceCount(state, you);
      const where = pos === 1 ? 'You lead the scores' : `You are ${ORDINALS[pos - 1]} in the scores${tiedText(state, you)}`;
      return {
        title: 'Buy a bulb',
        detail: `You came 3rd. ${where}, so you may buy ${k === 1 ? 'only the cheapest card' : k >= state.market.faceUp.length ? 'any card' : `one of the ${k} cheapest`}.`,
      };
    }
    default:
      return null;
  }
}

function secondSuit(state) {
  const card = state.resolution?.cards?.[1];
  return card === undefined ? '' : ` with a ${SUIT_SINGULAR[suitOf(card)]}`;
}

function tiedText(state, you) {
  const mine = state.players[you].score;
  const tied = state.players.filter((p, i) => i !== you && p.score === mine).length;
  return tied ? ` (ties count as the ${state.rules.buyTies === 'higher' ? 'higher' : 'lower'} place)` : '';
}

/** The power a card would trigger if it came 2nd, for card tooltips. */
export function powerHint(state, card) {
  return powerTitle(powerForSuit(state.rules, suitOf(card)));
}

/** A one-paragraph text summary of a finished game, for copying. */
export function resultSummary(state) {
  const r = state.result;
  const lines = r.ranking.map((i, n) => `${n + 1}. ${state.players[i].name} (${state.players[i].level ?? 'human'}): ${state.players[i].score}`);
  return [`Tulip Mania result, seed ${state.seed}, ${r.tricks} days`, ...lines].join('\n');
}
