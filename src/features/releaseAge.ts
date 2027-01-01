import type BratPlugin from "../main";
import type { Release } from "./githubUtils";

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const PLUGIN_FILES = ["main.js", "manifest.json", "styles.css"];

/**
 * How old a release must be before BRAT installs it
 *
 * @param plugin  - ThePlugin
 * @param ownDays - the number of days set for the plugin or theme itself, if any
 *
 * @returns the number of days, 0 if there is no waiting period
 */
export const getMinimumReleaseAge = (plugin: BratPlugin, ownDays?: number): number => {
	const days = ownDays ?? plugin.settings.minimumReleaseAgeDays;
	return Number.isFinite(days) && days > 0 ? days : 0;
};

/** The newest moment something may have been published to be old enough, or undefined without a waiting period */
export const getReleaseAgeCutoff = (days: number): Date | undefined => (days > 0 ? new Date(Date.now() - days * DAY_IN_MS) : undefined);

/** When a release last changed. Files can be replaced later, so their dates count as well */
export const getReleaseDate = (release: Release): Date => {
	const fileDates = release.assets.filter((asset) => PLUGIN_FILES.includes(asset.name)).map((asset) => asset.updated_at);
	const dates = [release.published_at, ...fileDates].map((date) => new Date(date ?? "").getTime()).filter((time) => !Number.isNaN(time));
	return new Date(Math.max(...dates));
};

/** Whether a date is known and not after the cutoff */
export const isOldEnough = (date: Date, cutoff: Date): boolean => date.getTime() <= cutoff.getTime();
