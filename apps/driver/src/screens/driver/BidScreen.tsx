import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ArrowRight } from 'phosphor-react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import {
  Body,
  Button,
  Caption,
  Micro,
  ScreenContainer,
  Title,
} from '@cabsy/shared';
import { BidSlider } from '@cabsy/shared';
import { colors } from '@cabsy/shared';
import { radius } from '@cabsy/shared';
import { spacing } from '@cabsy/shared';
import { driverEvents, useSocketEvent } from '@cabsy/shared';
import { ServerEvents } from '@cabsy/shared';
import { useAuthStore } from '@cabsy/shared';
import { useBidsStore } from '@cabsy/shared';
import { useRideStore } from '@cabsy/shared';
import type {
  BidWithDriver,
  RideAssignedPayload,
  RideBidLostPayload,
  RideBidUpdatePayload,
  RideExpiredPayload,
} from '@cabsy/shared';
import type { DriverStackParamList } from './types';

type Props = NativeStackScreenProps<DriverStackParamList, 'Bid'>;

const BID_STEP = 10;
const FLOOR_RATIO = 0.7;
const CEILING_RATIO = 1.5;
const AUTO_BACK_MS = 3000;

type Outcome = 'idle' | 'placed' | 'lost' | 'expired';

const formatPrice = (amount: number): string => `₹${amount}`;

const snapToStep = (n: number): number => Math.round(n / BID_STEP) * BID_STEP;

export default function BidScreen({
  navigation,
  route,
}: Props): React.JSX.Element {
  const { request } = route.params;
  const { ride, suggestedFare, biddingEndsAt } = request;

  const user = useAuthStore((s) => s.user);
  const setBids = useBidsStore((s) => s.setBids);
  const applyBidUpdate = useBidsStore((s) => s.applyBidUpdate);
  const bids = useBidsStore((s) => s.bids);
  const setRide = useRideStore((s) => s.setRide);

  const floor = useMemo(
    () => snapToStep(suggestedFare * FLOOR_RATIO),
    [suggestedFare],
  );
  const ceiling = useMemo(
    () => snapToStep(suggestedFare * CEILING_RATIO),
    [suggestedFare],
  );

  const [amount, setAmount] = useState<number>(suggestedFare);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasPlaced, setHasPlaced] = useState(false);
  const [lastPlacedAmount, setLastPlacedAmount] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<Outcome>('idle');
  const [secondsLeft, setSecondsLeft] = useState<number>(() => {
    const ms = new Date(biddingEndsAt).getTime() - Date.now();
    return Math.max(0, Math.ceil(ms / 1000));
  });

  useEffect(() => {
    setBids(ride.id, []);
  }, [ride.id, setBids]);

  useEffect(() => {
    const tick = setInterval(() => {
      const ms = new Date(biddingEndsAt).getTime() - Date.now();
      setSecondsLeft(Math.max(0, Math.ceil(ms / 1000)));
    }, 1000);
    return () => clearInterval(tick);
  }, [biddingEndsAt]);

  const windowOpen = secondsLeft > 0;
  const inputDisabled = !windowOpen || outcome !== 'idle' || submitting;

  // Revisions are downward-only — clamp the slider's ceiling to lastPlaced - step.
  const effectiveCeiling = hasPlaced && lastPlacedAmount !== null
    ? Math.max(floor, Math.min(ceiling, lastPlacedAmount - BID_STEP))
    : ceiling;

  const inBounds = amount >= floor && amount <= effectiveCeiling;

  const submit = useCallback(async () => {
    setError(null);
    if (!inBounds) {
      setError(
        hasPlaced
          ? `Lower than your last bid. Try ${formatPrice(floor)}–${formatPrice(effectiveCeiling)}.`
          : `Enter a bid between ${formatPrice(floor)} and ${formatPrice(ceiling)}.`,
      );
      return;
    }
    setSubmitting(true);
    try {
      if (hasPlaced) {
        await driverEvents.reviseBid(ride.id, amount);
      } else {
        await driverEvents.placeBid(ride.id, amount);
      }
      setHasPlaced(true);
      setLastPlacedAmount(amount);
      setOutcome('placed');
    } catch (e) {
      const message =
        e instanceof Error && e.message ? e.message : "Couldn't place bid. Try again?";
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [amount, ceiling, effectiveCeiling, floor, hasPlaced, inBounds, ride.id]);

  useSocketEvent<RideBidUpdatePayload>(
    ServerEvents.RideBidUpdate,
    (payload) => {
      if (payload.rideId !== ride.id) return;
      applyBidUpdate(payload);
    },
    [applyBidUpdate, ride.id],
  );

  useSocketEvent<RideAssignedPayload>(
    ServerEvents.RideAssigned,
    (payload) => {
      if (payload.ride.id !== ride.id) return;
      const wonByMe =
        user?.id !== undefined && payload.bid.driverId === user.id;
      if (wonByMe) {
        setRide({
          ...payload.ride,
          finalFare: payload.bid.amount,
          assignedDriverId: payload.bid.driverId,
          status: 'assigned',
        });
        navigation.replace('Tracking');
      } else {
        setOutcome('lost');
      }
    },
    [navigation, ride.id, setRide, user?.id],
  );

  useSocketEvent<RideBidLostPayload>(
    ServerEvents.RideBidLost,
    (payload) => {
      if (payload.rideId !== ride.id) return;
      setOutcome('lost');
    },
    [ride.id],
  );

  useSocketEvent<RideExpiredPayload>(
    ServerEvents.RideExpired,
    (payload) => {
      if (payload.rideId !== ride.id) return;
      setOutcome('expired');
    },
    [ride.id],
  );

  useEffect(() => {
    if (outcome !== 'lost' && outcome !== 'expired') return;
    const t = setTimeout(() => navigation.goBack(), AUTO_BACK_MS);
    return () => clearTimeout(t);
  }, [navigation, outcome]);

  const myBidId = useMemo(() => {
    if (!user?.id) return null;
    return bids.find((b) => b.driverId === user.id)?.id ?? null;
  }, [bids, user?.id]);

  const competing = useMemo(
    () => bids.filter((b) => b.id !== myBidId),
    [bids, myBidId],
  );

  const lowest = competing[0];
  const myRank = useMemo(() => {
    if (!hasPlaced) return null;
    const idx = bids.findIndex((b) => b.id === myBidId);
    return idx >= 0 ? idx + 1 : null;
  }, [bids, hasPlaced, myBidId]);

  const ctaLabel = hasPlaced
    ? `Revise bid · ${formatPrice(amount)}`
    : `Place bid · ${formatPrice(amount)}`;

  const ctaDisabled = inputDisabled || !inBounds;

  return (
    <ScreenContainer padded={false} scroll={false}>
      <View style={styles.body}>
        <View
          style={styles.summary}
          accessible
          accessibilityLabel={`Trip from ${ride.pickupAddress} to ${ride.dropAddress}`}
        >
          <Caption color="secondary" numberOfLines={1} style={styles.flex}>
            {ride.pickupAddress}
          </Caption>
          {/* Decorative arrow — already conveyed by the wrapping label. */}
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <ArrowRight
              size={14}
              color={colors.ink.secondary}
              weight="regular"
            />
          </View>
          <Caption color="secondary" numberOfLines={1} style={styles.flex}>
            {ride.dropAddress}
          </Caption>
        </View>

        <View style={styles.inputBlock}>
          <Caption
            color="secondary"
            accessibilityLabel={`Suggested fare rupees ${suggestedFare}`}
          >
            {`Suggested ${formatPrice(suggestedFare)}`}
          </Caption>
          <BidSlider
            floor={floor}
            ceiling={effectiveCeiling}
            suggested={suggestedFare}
            value={amount}
            onChange={setAmount}
            step={BID_STEP}
          />
        </View>

        {lowest ? (
          <Caption
            color="secondary"
            style={styles.statusLine}
            accessibilityLabel={`Lowest bid rupees ${lowest.amount}${
              myRank !== null ? `, you are ranked number ${myRank}` : ''
            }`}
          >
            {`Lowest bid: ${formatPrice(lowest.amount)}${
              myRank !== null ? ` · You are #${myRank}` : ''
            }`}
          </Caption>
        ) : null}

        <View style={styles.divider} />

        <View style={styles.listHeader}>
          <Micro color="secondary">Other bids</Micro>
          <Micro
            color="secondary"
            accessibilityLabel={`Bidding closes in ${secondsLeft} seconds`}
            accessibilityLiveRegion="polite"
          >{`${secondsLeft}s left`}</Micro>
        </View>

        <View style={styles.list}>
          {competing.length === 0 ? (
            <Body color="tertiary" style={styles.emptyList}>
              No other bids yet.
            </Body>
          ) : (
            competing.map((bid) => <CompetingRow key={bid.id} bid={bid} />)
          )}
        </View>

        {outcome === 'placed' ? (
          <Caption color="success" style={styles.outcome}>
            {hasPlaced && lastPlacedAmount !== null
              ? `Bid placed · ${formatPrice(lastPlacedAmount)}`
              : 'Bid placed'}
          </Caption>
        ) : null}
        {outcome === 'lost' ? (
          <Caption color="secondary" style={styles.outcome}>
            Another driver was selected.
          </Caption>
        ) : null}
        {outcome === 'expired' ? (
          <Caption color="secondary" style={styles.outcome}>
            Bidding ended.
          </Caption>
        ) : null}
        {error ? (
          <Caption color="danger" style={styles.outcome}>
            {error}
          </Caption>
        ) : null}

        <View style={styles.cta}>
          <Button
            label={ctaLabel}
            accessibilityLabel={
              hasPlaced
                ? `Revise bid to rupees ${amount}`
                : `Place bid of rupees ${amount}`
            }
            size="lg"
            fullWidth
            loading={submitting}
            disabled={ctaDisabled}
            onPress={submit}
          />
        </View>
      </View>
    </ScreenContainer>
  );
}

interface CompetingRowProps {
  bid: BidWithDriver;
}

function CompetingRow({ bid }: CompetingRowProps): React.JSX.Element {
  return (
    <View
      style={styles.compRow}
      accessible
      accessibilityLabel={`Competing driver rated ${bid.driverRating.toFixed(
        1,
      )} out of 5, bid rupees ${bid.amount}`}
    >
      <Body color="secondary">
        {`Driver · ${bid.driverRating.toFixed(1)}★`}
      </Body>
      <Title>{formatPrice(bid.amount)}</Title>
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.lg,
  },
  flex: {
    flex: 1,
  },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingBottom: spacing.base,
  },
  inputBlock: {
    backgroundColor: colors.bg.surface,
    borderRadius: radius.card,
    padding: spacing.base,
    gap: spacing.md,
  },
  statusLine: {
    marginTop: spacing.md,
  },
  divider: {
    height: 1,
    backgroundColor: colors.divider,
    marginVertical: spacing.base,
  },
  listHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  list: {
    flex: 1,
  },
  emptyList: {
    paddingVertical: spacing.lg,
  },
  compRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  outcome: {
    marginTop: spacing.md,
  },
  cta: {
    marginTop: spacing.base,
  },
});
