import { Host } from '@expo/ui';
import { AlertDialog, Column, RadioButton, Row, Text, TextButton } from '@expo/ui/jetpack-compose';
import { defaultMinSize, fillMaxWidth, padding, selectable, selectableGroup } from '@expo/ui/jetpack-compose/modifiers';
import { StyleSheet } from 'react-native';

import { useEnvironment } from '@/environment';
import { themes } from '@/theme/tokens';

/** A row at least tall enough for a thumb (Android's 48 dp), growing as large text wraps (Q16). */
const ROW = 48;
/** Between the radio and its words, as in Material's own choice dialogs. */
const GAP = 12;

export type Choice<T extends string> = { value: T; label: string };

/**
 * Choosing one of a few, in Material 3's own dialog (Compose's `AlertDialog` with a radio list, through Expo UI), as
 * Android's own settings ask (FEED-191). Each whole row is the radio, so TalkBack reads it as one choice, checked or
 * not (Q15). Tapping one chooses it; Cancel, Back or a tap outside changes nothing. The chosen radio is Gold, which
 * means active (D5, Q30); the rest is in the theme's colours (Q19), as `ConfirmDialog` is (D56).
 */
export function ChoiceDialog<T extends string>({
  open,
  title,
  choices,
  selected,
  onChoose,
  onCancel,
}: {
  open: boolean;
  title: string;
  choices: readonly Choice<T>[];
  selected: T;
  onChoose: (value: T) => void;
  onCancel: () => void;
}) {
  const theme = themes[useEnvironment().colorScheme];
  if (!open) return null;

  return (
    // Fills the screen without catching touches; the dialog is a window of its own over everything.
    <Host style={StyleSheet.absoluteFill} pointerEvents="none">
      <AlertDialog
        onDismissRequest={onCancel}
        colors={{ containerColor: theme.surface, titleContentColor: theme.text, textContentColor: theme.text }}
      >
        <AlertDialog.Title>
          <Text style={{ typography: 'headlineSmall' }}>{title}</Text>
        </AlertDialog.Title>
        <AlertDialog.Text>
          <Column modifiers={[selectableGroup()]}>
            {choices.map((choice) => (
              <Row
                key={choice.value}
                verticalAlignment="center"
                modifiers={[fillMaxWidth(), defaultMinSize({ minHeight: ROW }), selectable(choice.value === selected, () => onChoose(choice.value), 'radioButton')]}
              >
                {/* The row takes the tap, so the radio itself has none (Material's pattern). */}
                <RadioButton selected={choice.value === selected} colors={{ selectedColor: theme.accent, unselectedColor: theme.textMuted }} />
                <Text style={{ typography: 'bodyLarge' }} modifiers={[padding(GAP, 0, 0, 0)]}>
                  {choice.label}
                </Text>
              </Row>
            ))}
          </Column>
        </AlertDialog.Text>
        <AlertDialog.DismissButton>
          <TextButton onClick={onCancel} colors={{ contentColor: theme.text }}>
            <Text style={{ typography: 'labelLarge' }}>Cancel</Text>
          </TextButton>
        </AlertDialog.DismissButton>
      </AlertDialog>
    </Host>
  );
}
