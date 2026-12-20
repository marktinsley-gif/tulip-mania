// The rules screen. It reads the rules in force, so it always matches the
// game being played, variants included.

import { SUIT_NAMES } from '../engine/cards.js';
import { POWERS, powerForSuit, startingRankText, targetScore } from '../engine/rules.js';
import { esc, placeTableHtml } from './view.js';
import { RELEASE } from './edition.js';

export function rulesHtml(rules) {
  const n = rules.startingDeckSize;
  const decks = rules.decks ?? 1;
  const marketCount = 52 * decks - 4 * n;
  const top = 1 + n / decks;
  const trump =
    rules.startingTrump === 'random'
      ? 'A random suit starts as trumps.'
      : rules.startingTrump === 'none'
        ? 'The game starts with no trumps.'
        : `${SUIT_NAMES[rules.startingTrump]} start as trumps.`;
  return `
  <p><b>Holland, 1637.</b> You are a speculator in the great tulip craze. Your cards are your bulbs. Each trick is a trading day: win days in a row to ride the boom, buy better bulbs, and let weak ones rot, ${rules.endCondition === 'targetScore' ? `until someone's fortune reaches ${targetScore(rules)} points and the bubble bursts` : 'until the market runs dry and the bubble bursts'}.</p>

  <h3>What you need</h3>
  <p>${decks === 2 ? 'Two standard 52-card decks shuffled together, so every card appears twice,' : 'A standard 52-card deck'} and 4 players. Aces are high. Suits rank, lowest first: clubs, diamonds, hearts, spades. That order only breaks ties.</p>

  <h3>Setting up</h3>
  <ul>
    <li>Shuffle the ${4 * n} cards ranked ${esc(startingRankText(rules))} and deal ${n} to each player. That is your whole deck, and it starts in your hand.</li>
    <li>The other ${marketCount} cards (${top + 1} to Ace) are the market. Shuffle them, turn ${rules.marketSize} face up in a row from lowest to highest, and keep the rest face down as the market deck.</li>
    <li>${esc(trump)} One player leads the first day.</li>
  </ul>

  <h3>A trading day</h3>
  <ul>
    <li>The leader plays any card. Going clockwise, everyone plays one card.${rules.mustFollowSuit ? ' You must follow the suit led if you can.' : rules.followFrom > 0 ? ` You may play any card until someone reaches ${rules.followFrom} points. From then on, you must follow the suit led if you can.` : ' You may play any card.'}</li>
    <li>Rank the four cards. Trumps beat the suit led, which beats every other suit.${rules.trumpsNeedVoid ? ' A trump only counts as a trump if its player had none of the suit led; otherwise it is just another off-suit card.' : ''} Within each group the higher rank wins. Two off-suit cards of the same rank are split by suit order.${decks === 2 ? ' When two identical cards meet, the one played first ranks higher.' : ''}</li>
    <li>Everyone gets a reward for their place, settled in order from 1st to 4th:</li>
  </ul>
  ${placeTableHtml(rules)}
  <ul>
    <li>${rules.rotting === 'optional' ? 'Everyone puts the card they played onto <b>their own</b> discard pile, face up, unless 4th place lets theirs rot.' : 'Everyone except 4th place puts the card they played onto <b>their own</b> discard pile, face up.'} Nobody collects the trick.</li>
    <li>When your hand is empty, your discard pile becomes your new hand.</li>
    <li>The winner leads the next day, unless the 2nd-place power hands the lead to someone else.</li>
  </ul>

  <h3>Buying from the market</h3>
  <p>Your place in the overall scores sets how much of the market you may choose from: the leader may take any of the ${rules.marketSize} cards, 2nd place the cheapest ${rules.marketSize - 1}, 3rd the cheapest ${rules.marketSize - 2}, and 4th only the cheapest. ${rules.buyTies === 'higher' ? 'Tied players count as the higher place. With scores of 4, 2, 2 and 0, both players on 2 count as 2nd, and at the start everyone counts as the leader.' : 'Tied players count as the lower place. With scores of 4, 2, 2 and 0, both players on 2 count as 3rd.'} A new card from the market deck fills the gap. When you come 3rd you must buy.${rules.endCondition === 'targetScore' ? ' Once the market deck is empty, the gaps stay empty; when every market card is gone, 3rd place gets nothing.' : ''}</p>

  <h3>The crash</h3>
  ${
    rules.endCondition === 'targetScore'
      ? `<p>The game ends the moment anyone reaches <b>${targetScore(rules)} points</b>: the rest of that day's rewards and choices are skipped. The highest score wins, and equal top scores share the win.</p>`
      : rules.endCondition === 'deckEmpty'
      ? `<p>When the market deck runs out, bought cards are no longer replaced, so the market shrinks. Once every market card has been sold, 3rd place's card rots too, just like 4th place's. While market cards remain, a player whose last card rots still takes a fresh start; after that, nothing can save them. The game ends after the day in which any player runs out of cards. The highest score wins, and equal top scores share the win: running out does not lose you the game.</p>`
      : `<p>When a bulb is bought and the market deck is empty, the game ends after that day. The highest score wins, and equal top scores share the win.</p>`
  }

  <h3>${RELEASE ? 'Fine points' : 'Choices made for this playtest'}</h3>
  ${RELEASE ? '' : '<p class="muted">These points were still open in the design, so the app makes a choice and lets you change most of them on the start screen.</p>'}
  <ul>
    <li>The starting trump is a random suit, and the first leader is a random player.</li>
    <li>Rewards are settled from 1st to 4th, so points scored by 1st and 2nd place count when working out what 3rd place may buy.</li>
    <li>Coming 3rd always buys a card while there are any. Replanting (the ${SUIT_NAMES[[0, 1, 2, 3].find((x) => powerForSuit(rules, x) === POWERS.RECALL)]} power) is optional, and you may replant the card you just played.</li>
    <li>Choosing trumps may keep the current suit.</li>
    ${rules.rotting === 'optional' ? '<li>4th place decides whether their card rots after 3rd place has bought.</li>' : `<li>A fresh start after your last card rots may take ${rules.rescueChoice === 'any' ? 'any market card' : 'only the cheapest market card'}.</li>`}
    ${rules.endCondition === 'deckEmpty' ? '<li>While the market deck is empty but some market cards are left, 3rd place still buys from those.</li>' : ''}
  </ul>`;
}
