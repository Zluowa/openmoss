import { PluginLibrary } from "~/components/PluginLibrary";
import { SettingsSectionShell } from "~/components/settings/SettingsPanelPrimitives";
import { useGT, T } from "gt-react";

export function GroupPluginsSection(props: { readonly workspacePath: string }) {
  const gt = useGT();

  return (
    <SettingsSectionShell title={gt("Plugins")}>
      <p className="mb-3 text-ui-sm text-muted-foreground">
        <T>Plugins are discovered from this hub&apos;s folder.</T>
      </p>
      <PluginLibrary embedded cwd={props.workspacePath} />
    </SettingsSectionShell>
  );
}
