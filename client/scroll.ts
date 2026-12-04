import type { RefObject } from "react";
import type { ScrollView, View } from "react-native";

const SCROLL_MARGIN = 8;

export function scrollToView(scroll: RefObject<ScrollView | null>, content: RefObject<View | null>, target: View) {
  if (!content.current) return;
  target.measureLayout(content.current, (_x, y) => scroll.current?.scrollTo({ y: Math.max(0, y - SCROLL_MARGIN), animated: false }));
}
