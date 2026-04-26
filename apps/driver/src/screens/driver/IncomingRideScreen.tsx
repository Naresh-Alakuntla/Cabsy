import React, { useEffect, useMemo, useRef } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import MapView, {
  Marker,
  Polyline,
  PROVIDER_GOOGLE,
  Region,
} from 'react-native-maps';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import {
  Avatar,
  Body,
  Button,
  Caption,
  Heading,
  Micro,
  Price,
  RatingStars,
  Title,
} from '@cabsy/shared';
import { colors } from '@cabsy/shared';
import { radius } from '@cabsy/shared';
import { spacing } from '@cabsy/shared';
import type { DriverStackParamList } from './types';

type Props = NativeStackScreenProps<DriverStackParamList, 'IncomingRide'>;

const DECISION_WINDOW_MS = 15_000;
const TIMER_BAR_HEIGHT = 2;

export default function IncomingRideScreen({
  navigation,
  route,
}: Props): React.JSX.Element {
  const { request } = route.params;
  const { ride, suggestedFare } = request;

  const progress = useSharedValue(1);

  // Trigger an auto-skip when the 15s window elapses without action.
  const expiredRef = useRef(false);
  useEffect(() => {
    progress.value = withTiming(0, {
      duration: DECISION_WINDOW_MS,
      easing: Easing.linear,
    });
    const t = setTimeout(() => {
      if (expiredRef.current) return;
      expiredRef.current = true;
      navigation.goBack();
    }, DECISION_WINDOW_MS);
    return () => clearTimeout(t);
  }, [navigation, progress]);

  const timerStyle = useAnimatedStyle(() => ({
    width: `${progress.value * 100}%`,
  }));

  const region: Region = useMemo(() => {
    const midLat = (ride.pickupLat + ride.dropLat) / 2;
    const midLng = (ride.pickupLng + ride.dropLng) / 2;
    const latSpan = Math.abs(ride.pickupLat - ride.dropLat) * 1.6 + 0.01;
    const lngSpan = Math.abs(ride.pickupLng - ride.dropLng) * 1.6 + 0.01;
    return {
      latitude: midLat,
      longitude: midLng,
      latitudeDelta: latSpan,
      longitudeDelta: lngSpan,
    };
  }, [ride.dropLat, ride.dropLng, ride.pickupLat, ride.pickupLng]);

  const tripDistanceKm = ride.distanceKm;
  // We don't have driver's live coords here; show "—" until the parent screen
  // wires them through (TODO once a shared driver-location hook lands).
  const distanceToPickupKm = null as number | null;

  const onPlaceBid = () => {
    expiredRef.current = true;
    navigation.replace('Bid', { request });
  };

  const onSkip = () => {
    expiredRef.current = true;
    navigation.goBack();
  };

  const polylineCoords = [
    { latitude: ride.pickupLat, longitude: ride.pickupLng },
    { latitude: ride.dropLat, longitude: ride.dropLng },
  ];

  // Placeholder rider identity until the dispatch payload includes one.
  const riderName = 'Rider';
  const riderRating = 5.0;

  return (
    <View style={styles.root}>
      <Animated.View
        style={[styles.timerBar, timerStyle]}
        accessibilityRole="progressbar"
        accessibilityLabel="Decision window remaining, 15 seconds"
      />

      <View style={styles.mapWrap}>
        <MapView
          provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
          style={StyleSheet.absoluteFill}
          initialRegion={region}
          pointerEvents="none"
          showsMyLocationButton={false}
          toolbarEnabled={false}
        >
          <Marker
            coordinate={{
              latitude: ride.pickupLat,
              longitude: ride.pickupLng,
            }}
            pinColor={colors.accent}
          />
          <Marker
            coordinate={{
              latitude: ride.dropLat,
              longitude: ride.dropLng,
            }}
            pinColor={colors.ink.primary}
          />
          <Polyline
            coordinates={polylineCoords}
            strokeColor={colors.accent}
            strokeWidth={3}
          />
        </MapView>
      </View>

      <View style={styles.body}>
        <Heading style={styles.heading} accessibilityRole="header">
          New ride request
        </Heading>

        <View style={styles.section}>
          <Micro color="secondary">Pickup</Micro>
          <Body
            color="primary"
            style={styles.address}
            numberOfLines={2}
            accessibilityLabel={`Pickup ${ride.pickupAddress}`}
          >
            {ride.pickupAddress}
          </Body>
        </View>

        <View style={styles.section}>
          <Micro color="secondary">Drop</Micro>
          <Body
            color="primary"
            style={styles.address}
            numberOfLines={2}
            accessibilityLabel={`Drop ${ride.dropAddress}`}
          >
            {ride.dropAddress}
          </Body>
        </View>

        <View style={styles.row}>
          <View style={styles.metric}>
            <Micro color="secondary">To pickup</Micro>
            <Title
              style={styles.metricValue}
              accessibilityLabel={
                distanceToPickupKm !== null
                  ? `Distance to pickup ${distanceToPickupKm.toFixed(1)} kilometres`
                  : 'Distance to pickup unavailable'
              }
            >
              {distanceToPickupKm !== null
                ? `${distanceToPickupKm.toFixed(1)} km`
                : '—'}
            </Title>
          </View>
          <View style={styles.metric}>
            <Micro color="secondary">Trip</Micro>
            <Title
              style={styles.metricValue}
              accessibilityLabel={`Trip distance ${tripDistanceKm.toFixed(1)} kilometres`}
            >
              {`${tripDistanceKm.toFixed(1)} km`}
            </Title>
          </View>
          <View style={styles.metric}>
            <Micro color="secondary">Suggested</Micro>
            <Price
              style={styles.suggested}
              accessibilityLabel={`Suggested fare rupees ${suggestedFare}`}
            >{`₹${suggestedFare}`}</Price>
          </View>
        </View>

        <View style={styles.riderRow}>
          <Avatar name={riderName} size={36} />
          <View style={styles.riderIdentity}>
            <Body color="primary">{riderName}</Body>
            <View style={styles.ratingRow}>
              <RatingStars value={riderRating} size={12} />
              <Caption
                color="secondary"
                style={styles.ratingValue}
                accessibilityLabel={`${riderRating.toFixed(1)} out of 5 stars`}
              >
                {riderRating.toFixed(1)}
              </Caption>
            </View>
          </View>
        </View>

        <View style={styles.actions}>
          <Button
            label="Place bid"
            accessibilityHint={`Suggested fare rupees ${suggestedFare}`}
            size="lg"
            fullWidth
            onPress={onPlaceBid}
          />
          <Pressable
            onPress={onSkip}
            accessibilityRole="button"
            accessibilityLabel="Skip ride request"
            style={styles.skip}
            hitSlop={8}
          >
            <Body color="secondary">Skip</Body>
          </Pressable>
        </View>
      </View>

    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg.primary,
  },
  timerBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    height: TIMER_BAR_HEIGHT,
    backgroundColor: colors.accent,
    zIndex: 10,
  },
  mapWrap: {
    height: '40%',
    backgroundColor: colors.bg.surface,
  },
  body: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.lg,
    gap: spacing.base,
  },
  heading: {
    marginBottom: spacing.xs,
  },
  section: {
    gap: spacing.xs,
  },
  address: {
    marginTop: 2,
  },
  row: {
    flexDirection: 'row',
    backgroundColor: colors.bg.surface,
    borderRadius: radius.card,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.base,
    justifyContent: 'space-between',
  },
  metric: {
    flexShrink: 0,
  },
  metricValue: {
    marginTop: spacing.xs,
  },
  suggested: {
    marginTop: spacing.xs,
    fontSize: 22,
    lineHeight: 28,
  },
  riderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  riderIdentity: {
    marginLeft: spacing.md,
  },
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  ratingValue: {
    marginLeft: spacing.xs,
  },
  actions: {
    marginTop: 'auto',
    gap: spacing.md,
  },
  skip: {
    alignSelf: 'center',
    paddingVertical: spacing.sm,
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
