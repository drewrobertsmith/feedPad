import { DropdownMenu, DropdownMenuItem, Host, Icon, RNHostView, SelectableDropdownMenuItem, Text } from '@expo/ui/jetpack-compose';
import type { ReactElement } from 'react';

import { useEnvironment } from '@/environment';
import { menuFace } from '@/theme/tokens';
import { typeScale } from '@/theme/type';

/**
 * One thing a menu does; a destructive one is brick (Q30). A menu of choices marks the current one (`selected`): its
 * items are Material's selectable ones, the chosen one checked and heard as selected (FEED-210).
 */
export type MenuAction = { label: string; destructive?: boolean; selected?: boolean; onPress: () => void };

const CHECK = require('../../assets/icons/check.xml');

/**
 * Android's own menu (Material 3's `DropdownMenu`, through Expo UI's Compose layer), anchored to the
 * React Native view it wraps. It opens when `open` says so, so the caller chooses how (a long-press);
 * a tap outside or back closes it. Choosing an action closes it first, then runs the action. The
 * wrapped view never takes a touch: what's under it keeps its own, as under `NativeSheet`. It takes a tone a
 * step lighter than what it sits `over`, the page or a sheet, so it never shares its colour (FEED-210).
 */
export function NativeMenu({
  open,
  onClose,
  actions,
  over = 'page',
  children,
}: {
  open: boolean;
  onClose: () => void;
  actions: MenuAction[];
  over?: 'page' | 'sheet';
  children: ReactElement;
}) {
  const { colorScheme, fontScale } = useEnvironment();
  const face = menuFace(colorScheme, over);
  // In the app's face, as the text field is (FEED-240), not Material's own.
  const { fontFamily, fontSize, lineHeight } = typeScale.action;
  const words = { fontFamily, fontSize: fontSize * fontScale, lineHeight: lineHeight * fontScale };
  const choose = (action: MenuAction) => () => {
    onClose();
    action.onPress();
  };
  return (
    <Host matchContents pointerEvents="none">
      <DropdownMenu expanded={open} onDismissRequest={onClose} color={face.background}>
        <DropdownMenu.Trigger>
          <RNHostView matchContents>{children}</RNHostView>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {actions.map((action) =>
            action.selected === undefined ? (
              <DropdownMenuItem
                key={action.label}
                elementColors={{ textColor: action.destructive ? face.destructive : face.text }}
                onClick={choose(action)}
              >
                <DropdownMenuItem.Text>
                  <Text style={words}>{action.label}</Text>
                </DropdownMenuItem.Text>
              </DropdownMenuItem>
            ) : (
              <SelectableDropdownMenuItem
                key={action.label}
                selected={action.selected}
                colors={{
                  containerColor: face.background,
                  selectedContainerColor: face.background,
                  textColor: face.text,
                  selectedTextColor: face.text,
                  selectedLeadingIconColor: face.text,
                }}
                onClick={choose(action)}
              >
                {/* The tick's room, kept in every item, so their names line up. */}
                <SelectableDropdownMenuItem.LeadingIcon>
                  <Icon source={CHECK} size={24} tint="transparent" />
                </SelectableDropdownMenuItem.LeadingIcon>
                <SelectableDropdownMenuItem.SelectedLeadingIcon>
                  <Icon source={CHECK} size={24} tint={face.text} />
                </SelectableDropdownMenuItem.SelectedLeadingIcon>
                <SelectableDropdownMenuItem.Text>
                  <Text style={words}>{action.label}</Text>
                </SelectableDropdownMenuItem.Text>
              </SelectableDropdownMenuItem>
            ),
          )}
        </DropdownMenu.Items>
      </DropdownMenu>
    </Host>
  );
}
