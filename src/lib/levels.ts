// How full a budget is, as a colour. Over is red and close is amber in every
// theme, so a full bar never looks like a normal one. The words use
// .text-bad and .text-warn from app.css.

type Level = string | null | undefined;

/** Background for a budget bar. */
export const levelFill = (level: Level) =>
	level === 'over' ? 'light-dark(#d32f2f, #ff6e66)' : level === 'warn' ? 'light-dark(#e08600, #ffb74d)' : 'var(--p2)';

/** Text class for words about a budget's state. */
export const levelText = (level: Level) => (level === 'over' ? 'text-bad' : level === 'warn' ? 'text-warn' : '');
