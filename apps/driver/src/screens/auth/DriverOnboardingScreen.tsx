import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import {
  Body,
  Button,
  Caption,
  Heading,
  Input,
  ScreenContainer,
} from '@cabsy/shared';
import { spacing } from '@cabsy/shared';
import * as apiDrivers from '@cabsy/shared';
import { useAuthStore } from '@cabsy/shared';
import type { AuthStackParamList } from '@cabsy/shared';

type Props = NativeStackScreenProps<AuthStackParamList, 'DriverOnboarding'>;

interface FormState {
  licenseNo: string;
  vehicleNo: string;
  vehicleModel: string;
}

export default function DriverOnboardingScreen(_: Props): React.JSX.Element {
  const setRole = useAuthStore(state => state.setRole);
  const [form, setForm] = useState<FormState>({
    licenseNo: '',
    vehicleNo: '',
    vehicleModel: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showFieldErrors, setShowFieldErrors] = useState(false);

  const update = (key: keyof FormState) => (value: string) => {
    setForm(prev => ({ ...prev, [key]: value }));
  };

  const allFilled =
    form.licenseNo.trim().length > 0 &&
    form.vehicleNo.trim().length > 0 &&
    form.vehicleModel.trim().length > 0;

  const fieldError = (value: string): string | undefined => {
    if (!showFieldErrors) {
      return undefined;
    }
    return value.trim().length === 0 ? 'Required' : undefined;
  };

  const onSubmit = async () => {
    setError(null);
    if (!allFilled) {
      setShowFieldErrors(true);
      return;
    }
    setSubmitting(true);
    try {
      await apiDrivers.onboardDriver({
        licenseNo: form.licenseNo.trim(),
        vehicleNo: form.vehicleNo.trim(),
        vehicleModel: form.vehicleModel.trim(),
      });
      setRole('driver');
    } catch {
      setError("Couldn't save your details. Try again?");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScreenContainer padded scroll>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.headerBlock}>
          <Heading accessibilityRole="header">Driver details</Heading>
          <Body color="secondary" style={styles.subhead}>
            We use these to verify and dispatch trips to you.
          </Body>
        </View>

        <View style={styles.field}>
          <Input
            label="License number"
            value={form.licenseNo}
            onChangeText={update('licenseNo')}
            error={fieldError(form.licenseNo)}
            editable={!submitting}
          />
        </View>
        <View style={styles.field}>
          <Input
            label="Vehicle number (plate)"
            value={form.vehicleNo}
            onChangeText={update('vehicleNo')}
            error={fieldError(form.vehicleNo)}
            editable={!submitting}
          />
        </View>
        <View style={styles.field}>
          <Input
            label="Vehicle model"
            value={form.vehicleModel}
            onChangeText={update('vehicleModel')}
            error={fieldError(form.vehicleModel)}
            editable={!submitting}
          />
        </View>

        <View style={styles.buttonBlock}>
          <Button
            label="Finish onboarding"
            onPress={onSubmit}
            variant="primary"
            size="lg"
            loading={submitting}
            disabled={!allFilled}
            fullWidth
          />
        </View>

        {error ? (
          <Caption color="danger" style={styles.error}>
            {error}
          </Caption>
        ) : null}
      </KeyboardAvoidingView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  headerBlock: {
    marginTop: spacing['2xl'],
    marginBottom: spacing.xl,
  },
  subhead: {
    marginTop: spacing.sm,
  },
  field: {
    marginBottom: spacing.base,
  },
  buttonBlock: {
    marginTop: spacing.lg,
  },
  error: {
    marginTop: spacing.md,
  },
});
