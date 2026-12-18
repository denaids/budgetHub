import React from 'react';
import { SafeAreaView, StyleSheet, View, ViewProps } from 'react-native';
import { colors } from '../theme/colors';
export function ScreenContainer({ children, style, ...props }: ViewProps) {
  return <SafeAreaView style={styles.safe}><View style={[styles.content,style]} {...props}>{children}</View></SafeAreaView>;
}
const styles = StyleSheet.create({ safe:{flex:1,backgroundColor:colors.background}, content:{flex:1,padding:20} });
