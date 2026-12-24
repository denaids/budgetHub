import React, { useEffect, useRef, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";

interface KeyboardAwareModalViewProps {
  style?: StyleProp<ViewStyle>;
  keyboardVerticalOffset?: number;
  children: React.ReactNode;
}

/**
 * Shared keyboard-aware wrapper for all React Native `<Modal>` overlays
 * (bottom-sheet, centered, and full-screen).
 *
 * - iOS: uses native `KeyboardAvoidingView` (`behavior="padding"`).
 * - Android: React Native `<Modal>` renders inside a separate native `Dialog`
 *   window that often does not resize with the Activity's soft-input mode
 *   (especially under edge-to-edge / MIUI / HyperOS). Tracking `keyboardDidShow`
 *   and comparing against the container's measured height ensures the modal stays
 *   anchored right above the keyboard without double-padding.
 */
export function KeyboardAwareModalView({
  style,
  keyboardVerticalOffset = 0,
  children,
}: KeyboardAwareModalViewProps) {
  const [androidKeyboardPadding, setAndroidKeyboardPadding] = useState(0);
  const layoutHeightRef = useRef(0);

  useEffect(() => {
    if (Platform.OS !== "android") return;

    const showSub = Keyboard.addListener("keyboardDidShow", (e) => {
      const kbHeight = Math.max(0, Math.round(e.endCoordinates?.height ?? 0));
      const kbScreenY = e.endCoordinates?.screenY ?? 0;
      const measuredHeight = layoutHeightRef.current;

      // If the Android Dialog already shrank above the keyboard, avoid double-padding.
      if (measuredHeight > 0 && kbScreenY > 0 && measuredHeight <= kbScreenY + 24) {
        setAndroidKeyboardPadding(0);
        return;
      }
      setAndroidKeyboardPadding(Math.max(0, kbHeight - keyboardVerticalOffset));
    });

    const hideSub = Keyboard.addListener("keyboardDidHide", () => {
      setAndroidKeyboardPadding(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
      setAndroidKeyboardPadding(0);
    };
  }, [keyboardVerticalOffset]);

  if (Platform.OS === "ios") {
    return (
      <KeyboardAvoidingView
        style={[{ flex: 1 }, style]}
        behavior="padding"
        keyboardVerticalOffset={keyboardVerticalOffset}
      >
        {children}
      </KeyboardAvoidingView>
    );
  }

  const handleLayout = (e: LayoutChangeEvent) => {
    layoutHeightRef.current = e.nativeEvent.layout.height;
  };

  return (
    <View
      onLayout={handleLayout}
      style={[
        { flex: 1 },
        style,
        androidKeyboardPadding > 0 ? { paddingBottom: androidKeyboardPadding } : null,
      ]}
    >
      {children}
    </View>
  );
}
