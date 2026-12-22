import type { SlackApp } from "./slack";

/**
 * The Slack app on this computer. T3 opens web links only, so opening the app or sending as the
 * user takes a local helper that you write and trust. Return one here to turn both on.
 */
export const slackApp: SlackApp | null = null;
