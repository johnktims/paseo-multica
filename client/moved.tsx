// A ticket or pull request screen that Paseo's host picker moved to another host (routing.ts).
// Paseo reopens the screen with the same params on the picked host; showing the record there would
// put one host's ticket under another host's name, so the screen shows the picked host's equivalent
// list instead (its inbox, board or pull requests), with a note saying where the record is and a
// button back to it. An unsent comment stays with the record (drafts.ts) and the note says so.
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { View } from "react-native";
import { hasDraft } from "./drafts";
import { MovedNote } from "./moved-note";
import type { OpenScreen } from "./open-on";
import { movedSection, ON_HOST } from "./routing";
import { MulticaHome } from "./screen";
import { ScreenRoot } from "./screen-root";
import { paletteOf } from "./palette";

interface MovedScreenProps extends PluginScreenProps {
  openScreen: OpenScreen;
  screenId: string;
  // The record, as the note names it ("LUM-12", "checkout-web#101").
  label: string | null;
  // Where its drafts are kept (drafts.ts), or null when it has none.
  draftKey: string | null;
}

export function MovedScreen({ screenId, label, draftKey, ...props }: MovedScreenProps) {
  const { theme, layout, params, openScreen } = props;
  const section = movedSection(screenId, params);
  const recordHost = params.host || params[ON_HOST];
  return (
    <ScreenRoot screenHost={props.host.id} keys={{ theme, compact: layout.compact }} chat={{ theme, compact: layout.compact, openScreen }}>
      <View style={{ flex: 1, backgroundColor: paletteOf(theme).page }}>
        <MovedNote theme={theme} compact={layout.compact} label={label} recordHost={recordHost} draft={draftKey !== null && hasDraft(draftKey)} openScreen={openScreen} back={{ screenId, params }} />
        <View style={{ flex: 1 }}>
          <MulticaHome theme={theme} layout={layout} openScreen={openScreen} params={{ section, [ON_HOST]: params[ON_HOST] }} />
        </View>
      </View>
    </ScreenRoot>
  );
}
