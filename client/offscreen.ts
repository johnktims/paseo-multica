// Long lists on the web (performance round 3): each row or card is drawn by the browser only while
// it is near the screen (CSS content-visibility). Rows off screen cost no layout, style or paint, and
// their looping animations (the Working shimmer, the beam) stand still, so a thread of hundreds of
// comments scrolls at full speed and a list of agents working costs little while it sits there. A
// row not drawn yet holds `estimate` px; once drawn the browser keeps its real height ("auto"), and
// keeps the view still as rows above it change size. Paint is clipped to the box, so `bleed` px
// around it stay drawn for a shadow. Phones draw natively and ignore it.
import { Platform, type ViewStyle } from "react-native";

export function offscreenSkip(estimate: number, bleed = 0): ViewStyle {
  if (Platform.OS !== "web") return {};
  return { contentVisibility: "auto", containIntrinsicSize: `auto ${estimate + bleed * 2}px`, ...(bleed ? { padding: bleed, margin: -bleed } : {}) } as ViewStyle;
}
