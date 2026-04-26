import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import {
  Body,
  Button,
  Caption,
  Heading,
  Micro,
  Price,
  ScreenContainer,
  Skeleton,
} from '@cabsy/shared';
import { colors } from '@cabsy/shared';
import { radius } from '@cabsy/shared';
import { spacing } from '@cabsy/shared';
import { getRideHistory } from '@cabsy/shared';
import type { Ride } from '@cabsy/shared';
import type { DriverStackParamList } from './types';

type Props = NativeStackScreenProps<DriverStackParamList, 'History'>;

type LoadState = 'idle' | 'loading' | 'ready' | 'error';

function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function statusLabel(status: Ride['status']): string {
  switch (status) {
    case 'completed':
      return 'Completed';
    case 'cancelled':
      return 'Cancelled';
    case 'expired':
      return 'Expired';
    case 'assigned':
    case 'started':
      return 'In progress';
    default:
      return 'Pending';
  }
}

export default function HistoryScreen(_props: Props): React.JSX.Element {
  const [rides, setRides] = useState<Ride[]>([]);
  const [state, setState] = useState<LoadState>('idle');
  const [refreshing, setRefreshing] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const fetchingRef = useRef(false);

  const load = useCallback(async () => {
    setState((prev) => (prev === 'ready' ? prev : 'loading'));
    try {
      const res = await getRideHistory();
      setRides(res.rides);
      setNextCursor(res.nextCursor);
      setState('ready');
    } catch {
      setState('error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const loadMore = useCallback(async () => {
    if (fetchingRef.current) return;
    if (!nextCursor) return;
    fetchingRef.current = true;
    setLoadingMore(true);
    try {
      const res = await getRideHistory(nextCursor);
      setRides((prev) => [...prev, ...res.rides]);
      setNextCursor(res.nextCursor);
    } catch {
      // Keep cursor so the user can scroll again to retry.
    } finally {
      setLoadingMore(false);
      fetchingRef.current = false;
    }
  }, [nextCursor]);

  if (state === 'loading' || state === 'idle') {
    return (
      <ScreenContainer padded scroll>
        <Heading style={styles.heading}>Your rides</Heading>
        <View style={styles.skeletonList}>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </View>
      </ScreenContainer>
    );
  }

  if (state === 'error') {
    return (
      <ScreenContainer padded>
        <Heading style={styles.heading}>Your rides</Heading>
        <View style={styles.errorBlock}>
          <Body color="secondary" style={styles.errorBody}>
            Couldn't load history. Try again?
          </Body>
          <Button label="Retry" size="md" onPress={() => void load()} />
        </View>
      </ScreenContainer>
    );
  }

  if (rides.length === 0) {
    return (
      <ScreenContainer padded>
        <Heading style={styles.heading}>Your rides</Heading>
        <View style={styles.emptyBlock}>
          <Body color="secondary">No rides yet.</Body>
          <Caption color="tertiary" style={styles.emptyHint}>
            Completed trips will show up here.
          </Caption>
        </View>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer padded={false} scroll={false}>
      <View style={styles.headerWrap}>
        <Heading>Your rides</Heading>
      </View>
      <FlashList
        data={rides}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <RideRow ride={item} />}
        estimatedItemSize={88}
        contentContainerStyle={styles.listContent}
        onEndReached={() => {
          void loadMore();
        }}
        onEndReachedThreshold={0.4}
        ListFooterComponent={
          loadingMore ? (
            <View style={styles.footer}>
              <ActivityIndicator color={colors.ink.secondary} />
            </View>
          ) : null
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.ink.secondary}
          />
        }
      />
    </ScreenContainer>
  );
}

interface RideRowProps {
  ride: Ride;
}

function RideRow({ ride }: RideRowProps): React.JSX.Element {
  const fare = ride.finalFare ?? ride.suggestedFare;
  const status = statusLabel(ride.status);
  const rowLabel = `Ride from ${ride.pickupAddress} to ${ride.dropAddress}, ${formatDate(
    ride.createdAt,
  )}, ${ride.distanceKm.toFixed(1)} kilometres, fare rupees ${fare}, status ${status.toLowerCase()}`;
  return (
    <View
      style={styles.row}
      accessible
      accessibilityRole="summary"
      accessibilityLabel={rowLabel}
    >
      <View style={styles.rowTop}>
        <Micro color="secondary">{formatDate(ride.createdAt)}</Micro>
        <Micro color="secondary">{status}</Micro>
      </View>
      <Body color="primary" numberOfLines={1} style={styles.rowAddress}>
        {ride.pickupAddress}
      </Body>
      <Body color="secondary" numberOfLines={1} style={styles.rowAddress}>
        {ride.dropAddress}
      </Body>
      <View style={styles.rowBottom}>
        <Caption color="secondary">{`${ride.distanceKm.toFixed(1)} km`}</Caption>
        <Price style={styles.fare}>{`₹${fare}`}</Price>
      </View>
    </View>
  );
}

function SkeletonRow(): React.JSX.Element {
  return (
    <View style={styles.row}>
      <Skeleton width="40%" height={11} />
      <View style={styles.skelGap} />
      <Skeleton width="80%" height={15} />
      <View style={styles.skelGap} />
      <Skeleton width="60%" height={15} />
      <View style={styles.skelGap} />
      <Skeleton width="30%" height={22} />
    </View>
  );
}

const styles = StyleSheet.create({
  heading: {
    marginTop: spacing.lg,
    marginBottom: spacing.lg,
  },
  headerWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.base,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xl,
  },
  row: {
    backgroundColor: colors.bg.surface,
    borderRadius: radius.card,
    padding: spacing.base,
    marginBottom: spacing.md,
  },
  rowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  rowAddress: {
    marginTop: 2,
  },
  rowBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
  },
  fare: {
    fontSize: 22,
    lineHeight: 28,
  },
  skeletonList: {
    gap: spacing.md,
  },
  skelGap: {
    height: spacing.sm,
  },
  emptyBlock: {
    paddingTop: spacing['2xl'],
  },
  emptyHint: {
    marginTop: spacing.sm,
  },
  errorBlock: {
    paddingTop: spacing['2xl'],
    gap: spacing.base,
  },
  errorBody: {
    marginBottom: spacing.sm,
  },
  footer: {
    paddingVertical: spacing.base,
    alignItems: 'center',
  },
});
