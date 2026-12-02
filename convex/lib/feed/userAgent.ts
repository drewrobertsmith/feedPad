import appConfig from '../../../app.json';

/**
 * How feedPad's server introduces itself on every request (FEED-170): its name, the app's version, and the page that
 * tells a site owner what it fetches and how to make it stop, served from `site/bot/` at feedpad.app.
 */
export const USER_AGENT = `feedPad/${appConfig.expo.version} (+https://feedpad.app/bot)`;
