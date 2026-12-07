// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MatchupMessage } from '../model/types';
import type { MatchupText } from './matchup-text';

interface MatchupMessageListProps {
  messages: readonly MatchupMessage[];
  text: MatchupText;
  /** Written when the list is empty; nothing is drawn without it. */
  emptyText?: string;
  className?: string;
}

const TONE_SIGN: Record<MatchupMessage['tone'], string> = { pro: '+', con: '-', info: '•' };

/** Sentences of the module as a list: a sign and a colour tell good news from bad news, the words say it too. */
export function MatchupMessageList({ messages, text, emptyText, className }: MatchupMessageListProps) {
  if (messages.length === 0) {
    return emptyText ? <p className="matchup-muted">{emptyText}</p> : null;
  }
  const toneLabel = (tone: MatchupMessage['tone']): string =>
    text.t(tone === 'pro' ? 'matchupToneGood' : tone === 'con' ? 'matchupToneBad' : 'matchupToneNote');
  return (
    <ul className={`matchup-messages${className ? ` ${className}` : ''}`}>
      {messages.map((message, index) => (
        <li key={`${message.key}-${index}`} className={`matchup-messages__item matchup-messages__item--${message.tone}`} data-message-key={message.key}>
          <span className="matchup-messages__sign" aria-hidden="true">{TONE_SIGN[message.tone]}</span>
          <span className="visually-hidden">{toneLabel(message.tone)}: </span>
          <span>{text.text(message)}</span>
        </li>
      ))}
    </ul>
  );
}
