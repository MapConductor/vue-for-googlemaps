import {
  GoogleMapViewState,
  type GoogleMapViewStateParams,
} from '@mapconductor/js-for-googlemaps';

/**
 * Creates the view state for a `<GoogleMapView>` / `<GoogleMapView2D>`. The
 * Vue counterpart of react-for-googlemaps' `useGoogleMapViewState`: call it
 * once in `setup()`.
 *
 * The state is a plain object on purpose. Keep it out of `ref()` /
 * `reactive()` (a deep proxy would wrap the map controller it holds); to
 * follow the camera, use `@camera-move-end` or read `state.cameraPosition`
 * in a handler.
 */
export function useGoogleMapViewState(params: GoogleMapViewStateParams = {}): GoogleMapViewState {
  return new GoogleMapViewState(params);
}
