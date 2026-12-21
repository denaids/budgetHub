import React from "react";
import { StyleSheet, View } from "react-native";
import { BackupRestoreCard } from "../components/BackupRestoreCard";
import { IntegrationSettingsCard } from "../components/IntegrationSettingsCard";
import { PinLockCard } from "../components/PinLockCard";

interface SettingsScreenProps {
  onChanged: () => void;
}

export function SettingsScreen({ onChanged }: SettingsScreenProps) {
  return (
    <View style={styles.container}>
      <IntegrationSettingsCard onConfigChanged={onChanged} />
      <BackupRestoreCard onDataRestored={onChanged} />
      <PinLockCard />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
});
