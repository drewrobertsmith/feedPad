import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

type Element = { props: { style?: StyleProp<ViewStyle> }; parent: Element | null };

/** The panel a sheet's row sits on (FEED-238): the nearest view around it with a colour of its own, and its corners. */
export function panelOf(row: Element | null): { face: unknown; top: unknown; bottom: unknown } | undefined {
  for (let node = row; node; node = node.parent) {
    const style = StyleSheet.flatten(node.props.style);
    if (style?.backgroundColor) return { face: style.backgroundColor, top: style.borderTopLeftRadius, bottom: style.borderBottomRightRadius };
  }
  return undefined;
}
