import { useObservedMapViewState } from '@mapconductor/js-sdk-vue/internal';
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
 * `reactive()` (a deep proxy would wrap the map controller it holds).
 * `state.cameraPosition`, `state.mapDesignType` and `state.uiSettings` are
 * reactive reads all the same: a template that reads one follows the map.
 */
export function useGoogleMapViewState(params: GoogleMapViewStateParams = {}): GoogleMapViewState {
  return useObservedMapViewState(new GoogleMapViewState(params));
}
