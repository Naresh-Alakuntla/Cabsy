import type { RideNewRequestPayload } from '@cabsy/shared';

export type DriverStackParamList = {
  Home: undefined;
  IncomingRide: { request: RideNewRequestPayload };
  Bid: { request: RideNewRequestPayload };
  Tracking: undefined;
  History: undefined;
  Rate: undefined;
};
