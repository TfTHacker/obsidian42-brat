import type { Setting } from "obsidian";

/**
 * Adds a field for a number of days. Anything that is not a number of 0 or more is ignored
 *
 * @param setting     - the setting to add the field to
 * @param days        - the current number, or undefined if not set
 * @param placeholder - shown while the field is empty
 * @param onChange    - gets the new number, or undefined when the field is cleared
 */
export const addReleaseAgeInput = (
	setting: Setting,
	days: number | undefined,
	placeholder: string,
	onChange: (days: number | undefined) => void,
): Setting =>
	setting.addText((input) => {
		input.inputEl.type = "number";
		input.inputEl.min = "0";
		input
			.setPlaceholder(placeholder)
			.setValue(days === undefined ? "" : String(days))
			.onChange((value) => {
				// A number field also reports an empty value while its text is not a valid number
				if (input.inputEl.validity.badInput) return;
				const newDays = value.trim() === "" ? undefined : Number(value);
				if (newDays === undefined || (Number.isFinite(newDays) && newDays >= 0)) onChange(newDays);
			});
	});
