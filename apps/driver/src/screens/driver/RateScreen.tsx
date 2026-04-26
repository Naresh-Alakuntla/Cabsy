import React, { useCallback, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import {
  Avatar,
  Body,
  Button,
  Caption,
  Heading,
  Micro,
  RatingStars,
  ScreenContainer,
} from '@cabsy/shared';
import { colors } from '@cabsy/shared';
import { radius } from '@cabsy/shared';
import { spacing } from '@cabsy/shared';
import { typography } from '@cabsy/shared';
import { rateRide } from '@cabsy/shared';
import { useBidsStore } from '@cabsy/shared';
import { useRideStore } from '@cabsy/shared';
import type { DriverStackParamList } from './types';

type Props = NativeStackScreenProps<DriverStackParamList, 'Rate'>;

export default function RateScreen({ navigation }: Props): React.JSX.Element {
  const ride = useRideStore((s) => s.currentRide);
  const clearRide = useRideStore((s) => s.clearRide);
  const clearBids = useBidsStore((s) => s.clearBids);

  const [stars, setStars] = useState<number>(0);
  const [comment, setComment] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const finish = useCallback(() => {
    clearRide();
    clearBids();
    navigation.popToTop();
  }, [clearBids, clearRide, navigation]);

  const onSubmit = useCallback(async () => {
    if (!ride) {
      finish();
      return;
    }
    if (stars < 1) {
      setError('Pick a rating to submit.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await rateRide(ride.id, {
        stars,
        comment: comment.trim() ? comment.trim() : undefined,
      });
      finish();
    } catch {
      setError("Couldn't submit. Try again?");
    } finally {
      setSubmitting(false);
    }
  }, [comment, finish, ride, stars]);

  const onSkip = useCallback(() => {
    finish();
  }, [finish]);

  if (!ride) {
    return (
      <ScreenContainer padded>
        <Heading style={styles.heading}>Rate the rider.</Heading>
        <Body color="secondary" style={styles.empty}>
          Nothing to rate right now.
        </Body>
        <Button label="Done" size="lg" onPress={finish} />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer padded scroll>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Heading style={styles.heading}>Rate the rider.</Heading>

        <View style={styles.identity}>
          <Avatar name="Rider" size={56} />
          <Body color="primary" style={styles.identityName}>
            Rider
          </Body>
        </View>

        <View style={styles.starsBlock}>
          <RatingStars
            value={stars}
            mode="picker"
            size={36}
            onChange={setStars}
          />
        </View>

        <View style={styles.commentBlock}>
          <Micro color="secondary" style={styles.commentLabel}>
            Comment (optional)
          </Micro>
          <View style={styles.commentField}>
            <TextInput
              value={comment}
              onChangeText={setComment}
              placeholder="Anything we should know?"
              placeholderTextColor={colors.ink.tertiary}
              multiline
              maxLength={500}
              style={styles.commentInput}
              editable={!submitting}
              selectionColor={colors.accent}
              accessibilityLabel="Comment, optional"
            />
          </View>
        </View>

        {error ? (
          <Caption color="danger" style={styles.error}>
            {error}
          </Caption>
        ) : null}

        <Button
          label="Submit"
          size="lg"
          fullWidth
          loading={submitting}
          disabled={stars < 1}
          onPress={onSubmit}
        />

        <Pressable
          onPress={onSkip}
          accessibilityRole="button"
          accessibilityLabel="Skip rating"
          accessibilityState={{ disabled: submitting }}
          style={styles.skip}
          hitSlop={8}
          disabled={submitting}
        >
          <Body color="secondary">Skip</Body>
        </Pressable>
      </KeyboardAvoidingView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  heading: {
    marginTop: spacing.xl,
    marginBottom: spacing.lg,
  },
  empty: {
    marginBottom: spacing.lg,
  },
  identity: {
    alignItems: 'center',
    marginBottom: spacing.xl,
  },
  identityName: {
    marginTop: spacing.md,
  },
  starsBlock: {
    alignItems: 'center',
    marginBottom: spacing.xl,
  },
  commentBlock: {
    marginBottom: spacing.lg,
  },
  commentLabel: {
    marginBottom: spacing.xs,
  },
  commentField: {
    backgroundColor: colors.bg.surface,
    borderRadius: radius.input,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    minHeight: 96,
    borderWidth: 1,
    borderColor: colors.divider,
  },
  commentInput: {
    color: colors.ink.primary,
    fontSize: typography.body.fontSize,
    lineHeight: typography.body.lineHeight,
    fontWeight: typography.body.fontWeight,
    textAlignVertical: 'top',
    padding: 0,
    minHeight: 96,
  },
  error: {
    marginBottom: spacing.md,
  },
  skip: {
    alignSelf: 'center',
    marginTop: spacing.base,
    paddingVertical: spacing.sm,
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
