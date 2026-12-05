import { useEffect, useRef } from "react";
import { StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { IconButton } from "react-native-paper";
import { colors } from "./MobileShell";

export function BackButton() {
  const router = useRouter();
  const navigationLocked = useRef(false);
  const unlockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (unlockTimer.current) clearTimeout(unlockTimer.current);
    },
    [],
  );

  const goBack = () => {
    if (navigationLocked.current) return;
    navigationLocked.current = true;
    if (router.canGoBack()) router.back();
    else router.replace("/dashboard");
    unlockTimer.current = setTimeout(() => {
      navigationLocked.current = false;
      unlockTimer.current = null;
    }, 500);
  };

  return (
    <IconButton
      icon="arrow-left"
      size={22}
      iconColor={colors.ink}
      accessibilityLabel="Go back"
      accessibilityHint="Returns to the previous screen, or Dashboard if there is no previous screen."
      onPress={goBack}
      style={styles.button}
      testID="screen-back-button"
    />
  );
}

const styles = StyleSheet.create({
  button: {
    width: 44,
    height: 44,
    margin: 0,
    borderRadius: 12,
    backgroundColor: colors.white,
  },
});
