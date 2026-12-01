// FILE: skillsSettingsModel.ts
// Purpose: The one way a skill's name is compared, so an enabled/disabled list matches it.
// Layer: Settings UI logic
// Exports: settingsSkillNameKey

export function settingsSkillNameKey(name: string): string {
  return name.trim().toLowerCase();
}
