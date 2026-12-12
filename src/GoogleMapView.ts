import {
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  toRaw,
  watch,
  type PropType,
} from 'vue';
import {
  MapViewScope,
  MarkerAnimationLayer,
  MapAttributionOverlay,
  InfoBubbleOverlay,
  createMapContextValue,
  mapViewBaseProps,
  provideMapContext,
  provideMapServiceRegistry,
  provideMapViewScope,
  type DefaultSlot,
  type InfoBubbleEntry,
  type MapViewBaseProps,
  type SdkComponent,
} from '@mapconductor/js-sdk-vue';
import {
  useMapViewStyle,
  useCameraRestriction,
  useMapUISettings,
  usePolylineTilingOptions,
  useCircleTilingOptions,
  useMarkerRenderingSupport,
} from '@mapconductor/js-sdk-vue/internal';
import {
  mapViewStateInternal,
  markerIconExtentPx,
  type CircleTilingOptions,
  type GeoPoint,
  type GeoRectBounds,
  type MapCameraPosition,
  type MapViewControllerInterface,
  type MarkerAnimationOverlayEntry,
  type MarkerTilingOptions,
  type OverlayCollector,
  type PolylineTilingOptions,
} from '@mapconductor/js-sdk-core';
import {
  GoogleMapProvider,
  GoogleMapProvider2D,
  type GoogleMapConfig,
  type GoogleMapViewController,
  type GoogleMapViewController2D,
  type GoogleMapViewStateInterface,
} from '@mapconductor/js-for-googlemaps';

/**
 * Props of `<GoogleMapView>` (3D) / `<GoogleMapView2D>`. Same names and
 * meaning as react-for-googlemaps' `GoogleMapViewProps`, except that `class`
 * and `style` (attributes) go on the outer element, and the children are the
 * default slot.
 */
export interface GoogleMapViewProps extends MapViewBaseProps<GoogleMapViewStateInterface> {
  mapId?: string;
  markerTilingOptions?: MarkerTilingOptions;
  /**
   * When the 2D map draws polylines as raster tiles ({@link PolylineTilingOptions.Default} if
   * omitted). Read when the map is created; a later value applies from the next time the
   * polylines are handed to the map. The 3D map draws every polyline itself.
   */
  polylineTilingOptions?: PolylineTilingOptions;
  /**
   * When to draw circles as raster tiles ({@link CircleTilingOptions.Default} if omitted).
   * Read when the map is created; a later value applies from the next time the circles are
   * handed to the map.
   */
  circleTilingOptions?: CircleTilingOptions;
  version?: string;
  onError?: (error: Error) => void;
  /** Comma-separated Maps JS API libraries to load (e.g. `"maps3d"`). */
  libraries?: string;
  minZoom?: number;
  maxZoom?: number;
  /** Restricts panning/zooming so the viewport cannot leave this rectangle. */
  restrictBounds?: GeoRectBounds;
}

/** The controllers both views hand to the overlay layers. */
type GoogleController = GoogleMapViewController | GoogleMapViewController2D;
/** js-for-googlemaps does not export `GoogleMapConfig2D`; this is its shape. */
type GoogleMapConfig2D = Parameters<GoogleMapProvider2D['initialize']>[0];

const fill = { width: '100%', height: '100%' } as const;
const overlayLayer = {
  position: 'absolute',
  inset: 0,
  pointerEvents: 'none',
  overflow: 'hidden',
} as const;

/**
 * Port of react-for-googlemaps' `GoogleMapView` (3D) and `GoogleMapView2D`.
 * The two React views are the same component except for the provider, the
 * config and the 2D-only tiling options; here they are one definition with
 * those three points switched on `mode`. The map and its controller come from
 * js-for-googlemaps; this file only wires them to Vue: the same steps in the
 * same order as the React views, with effects as watchers and the context as
 * provide/inject.
 */
function defineGoogleMapView(name: string, mode: '3d' | '2d') {
  return defineComponent({
    name,
    props: {
      ...mapViewBaseProps<GoogleMapViewStateInterface>(),
      mapId: String,
      markerTilingOptions: Object as PropType<MarkerTilingOptions>,
      polylineTilingOptions: Object as PropType<PolylineTilingOptions>,
      circleTilingOptions: Object as PropType<CircleTilingOptions>,
      version: String,
      onError: Function as PropType<(error: Error) => void>,
      libraries: String,
      minZoom: Number,
      maxZoom: Number,
      restrictBounds: Object as PropType<GeoRectBounds>,
    },
    setup(props, { slots }) {
      // The view owns its state for its lifetime, as the React view's mount
      // effect does. Unwrapped: the controller and listeners need the object.
      const state = toRaw(props.state);

      const container = ref<HTMLDivElement | null>(null);
      const provider = mode === '3d' ? new GoogleMapProvider() : new GoogleMapProvider2D();
      const scope = new MapViewScope();
      const controller = shallowRef<MapViewControllerInterface | null>(null);
      const typedController = shallowRef<GoogleController | null>(null);
      const bubbleEntries = shallowRef<InfoBubbleEntry[]>([]);
      const animationEntries = shallowRef<MarkerAnimationOverlayEntry[]>([]);
      const cameraTick = shallowRef(0);
      const bridgeUnsubs: (() => void)[] = [];

      const context = createMapContextValue({ controller: null, isReady: false, isLoaded: false, state });
      provideMapContext(context);
      provideMapViewScope(scope);
      provideMapServiceRegistry(state.serviceRegistry);

      // 地図の見た目。何が起きるかはこのバックエンドが宣言した能力で決まる。
      // 3D と 2D で同じ一行で、ここが抜けていると片方だけスタイルが黙って無視される。
      useMapViewStyle(state, controller, () => props.mapStyle, () => props.onStyleDiagnostics);

      // One map per mapId, as the React effect's deps ([mapId, state.apiKey];
      // the state, and so its apiKey, is fixed for the view's lifetime here).
      // Design changes are applied live via the controller (the state's
      // mapDesignType setter), so they never recreate the map.
      let teardown: (() => void) | null = null;
      const initMap = () => {
        if (!container.value) return;
        const libraryList = props.libraries?.split(',') || [];
        let initializing: Promise<MapViewControllerInterface>;
        if (mode === '3d') {
          const mapDesignType = state.mapDesignType.getValue().toUpperCase();
          if (mapDesignType !== 'ROADMAP' && mapDesignType !== 'HYBRID' && mapDesignType !== 'SATELLITE') {
            throw new Error(`Map3D supports only following mapDesignTypes: ROADMAP, HYBRID, and SATELLITE.`);
          }
          const config: GoogleMapConfig = {
            container: container.value,
            apiKey: state.apiKey,
            mapId: props.mapId,
            initCameraPosition: state.cameraPosition,
            mapDesignType: mapDesignType,
            markerTilingOptions: props.markerTilingOptions,
            version: props.version,
            libraries: libraryList,
            minZoom: props.minZoom,
            maxZoom: props.maxZoom,
            restrictBounds: props.restrictBounds,
          };
          initializing = (provider as GoogleMapProvider).initialize(config);
        } else {
          const config: GoogleMapConfig2D = {
            container: container.value,
            apiKey: state.apiKey,
            mapId: props.mapId,
            initCameraPosition: state.cameraPosition,
            mapDesignType: state.mapDesignType.getValue(),
            markerTilingOptions: props.markerTilingOptions,
            polylineTilingOptions: props.polylineTilingOptions,
            circleTilingOptions: props.circleTilingOptions,
            version: props.version,
            libraries: libraryList,
            minZoom: props.minZoom,
            maxZoom: props.maxZoom,
            restrictBounds: props.restrictBounds,
          };
          initializing = (provider as GoogleMapProvider2D).initialize(config);
        }

        let cancelled = false;
        initializing
          .then((ctrl: MapViewControllerInterface) => {
            if (cancelled) return;
            const typed = ctrl as GoogleController;

            mapViewStateInternal(state).setController(ctrl);
            // A design change redraws what the camera overlays read from the design
            // (its attribution), as a camera change does.
            mapViewStateInternal(state).setMapDesignTypeChangeListener(() => { cameraTick.value++; });
            mapViewStateInternal(state).setCameraPositionChangeListener(() => {
              cameraTick.value++;
            });
            controller.value = ctrl;
            context.controller = ctrl;
            typedController.value = typed;

            ctrl.setCameraMoveStartListener((camera: MapCameraPosition) => {
              mapViewStateInternal(state).updateCameraPosition(camera);
              props.onCameraMoveStart?.(camera);
            });
            ctrl.setCameraMoveListener((camera: MapCameraPosition) => {
              mapViewStateInternal(state).updateCameraPosition(camera);
              props.onCameraMove?.(camera);
              cameraTick.value++;
            });
            ctrl.setCameraMoveEndListener((camera: MapCameraPosition) => {
              mapViewStateInternal(state).updateCameraPosition(camera);
              props.onCameraMoveEnd?.(camera);
              cameraTick.value++;
            });
            ctrl.setMapClickListener((point: GeoPoint) => props.onMapClick?.(point));
            ctrl.setMapLongClickListener((point: GeoPoint) => props.onMapLongClick?.(point));
            // Force bubble position recalculation once the map is fully ready (projection available).
            // getProjection() may return null right after new Map() — this listener fires after
            // tilesloaded, at which point the projection is guaranteed to be available.
            ctrl.setMapInitializedListener(() => {
              const initialCamera = typedController.value?.getCameraPosition() ?? null;
              // 地図が出来た時点の実カメラ（visibleRegion 込み）を state へ流し込む。
              if (initialCamera) mapViewStateInternal(state).updateCameraPosition(initialCamera);
              context.isLoaded = true;
              props.onMapLoaded?.(state);
              cameraTick.value++;
            });

            const registry = scope.buildRegistry();
            for (const overlay of registry.getAll()) {
              bridgeUnsubs.push(overlay.subscribe((data) => {
                overlay.render(data, ctrl).catch(console.error);
              }));
            }

            bridgeUnsubs.push(scope.bubbleCollector.subscribe((map) => {
              bubbleEntries.value = Array.from(map.values());
            }));

            // Drop/Bounce animations go to the screen-space overlay.
            typed.setMarkerAnimationOverlayHost(scope.markerAnimationStore.start);
            bridgeUnsubs.push(() => typedController.value?.setMarkerAnimationOverlayHost(null));
            bridgeUnsubs.push(scope.markerAnimationStore.subscribe((entries) => {
              animationEntries.value = entries;
            }));

            // Route per-state changes (e.g. setPosition during a drag, or
            // MarkerState.animate()) to the targeted update*() methods. Mirrors
            // Android's MapViewBase.kt DisposableEffect(controller) block.
            const c = ctrl as unknown as Record<string, (s: never) => unknown>;
            const setupUpdateHandler = <S extends { id: string }>(
              collector: OverlayCollector<S>,
              hasMethod: string,
              updateMethod: string,
              onUpdated?: () => void,
            ) => {
              collector.setUpdateHandler((overlayState) => {
                if ((c[hasMethod] as (s: S) => boolean)?.(overlayState)) {
                  void (c[updateMethod] as (s: S) => Promise<void>)?.(overlayState);
                  onUpdated?.();
                }
              });
              bridgeUnsubs.push(() => collector.setUpdateHandler(null));
            };

            // The marker handler also bumps cameraTick so open InfoBubbles
            // re-project while their marker is being dragged.
            setupUpdateHandler(scope.markerCollector, 'hasMarker', 'updateMarker', () => { cameraTick.value++; });
            setupUpdateHandler(scope.circleCollector, 'hasCircle', 'updateCircle');
            setupUpdateHandler(scope.polylineCollector, 'hasPolyline', 'updatePolyline');
            setupUpdateHandler(scope.polygonCollector, 'hasPolygon', 'updatePolygon');
            setupUpdateHandler(scope.groundImageCollector, 'hasGroundImage', 'updateGroundImage');
            setupUpdateHandler(scope.rasterLayerCollector, 'hasRasterLayer', 'updateRasterLayer');

            context.isReady = true;
          })
          .catch((error: Error) => {
            if (cancelled) return;
            console.error('Failed to initialize Google Maps:', error);
            props.onError?.(error);
          });

        teardown = () => {
          cancelled = true;
          mapViewStateInternal(state).setMapDesignTypeChangeListener(null);
          mapViewStateInternal(state).setCameraPositionChangeListener(null);
          mapViewStateInternal(state).setController(null);
          typedController.value = null;
          bridgeUnsubs.forEach((unsub) => unsub());
          bridgeUnsubs.length = 0;
          provider.destroy();
        };
      };
      const destroyMap = () => {
        teardown?.();
        teardown = null;
      };

      onMounted(() => {
        initMap();
        watch(() => props.mapId, () => {
          destroyMap();
          initMap();
        });
      });
      onBeforeUnmount(destroyMap);

      useMapUISettings(state, controller);
      if (mode === '2d') {
        usePolylineTilingOptions(controller, () => props.polylineTilingOptions);
        useCircleTilingOptions(controller, () => props.circleTilingOptions);
      }
      // マップ生成時 config だけでなく、prop の変化にも追随させる（android-sdk 相当）。
      useCameraRestriction(controller, () => ({
        cameraRestriction: props.cameraRestriction,
        restrictBounds: props.restrictBounds,
        minZoom: props.minZoom,
        maxZoom: props.maxZoom,
      }));

      // マーカー描画 capability をこのマップのサービスレジストリへ登録する。
      useMarkerRenderingSupport(state, scope, controller);

      // Everything that moves with the camera, in a component of its own: the
      // React view re-renders as a whole on every camera tick, children
      // included. Here only this part does, and the app's slot is left alone.
      const CameraOverlays = defineComponent({
        name: mode === '3d' ? 'GoogleMapCameraOverlays' : 'GoogleMap2DCameraOverlays',
        setup() {
          return () => {
            void cameraTick.value;
            const typed = typedController.value;
            return [
              h(MapAttributionOverlay, {
                scope,
                camera: state.cameraPosition,
                designAttributionRules: state.mapDesignType.attributionRules,
              }),
              animationEntries.value.length > 0 && typed
                ? h(MarkerAnimationLayer, {
                    entries: animationEntries.value,
                    resolveScreenOffset: (entry) => typed.holder.toScreenOffset(entry.state.position),
                  })
                : null,
              bubbleEntries.value.length > 0 && typed
                ? h('div', { style: overlayLayer }, bubbleEntries.value.map((entry) => {
                    const screenOffset = typed.holder.toScreenOffset(entry.positionProvider());
                    if (!screenOffset) return null;
                    const icon = entry.icon;
                    return h(
                      InfoBubbleOverlay,
                      {
                        key: entry.id,
                        positionOffset: screenOffset,
                        iconSize: markerIconExtentPx(icon),
                        iconOffset: icon ? icon.anchor : { x: 0.5, y: 0.5 },
                        infoAnchorOffset: icon ? icon.infoAnchor : { x: 0.5, y: 0.5 },
                        tailOffset: entry.tailOffset,
                        bubbleStyle: { pointerEvents: 'auto' },
                      },
                      { default: () => [entry.content()] },
                    );
                  }))
                : null,
            ];
          };
        },
      });

      return () =>
        h('div', { style: { position: 'relative', ...fill } }, [
          h('div', { ref: container, style: fill }),
          h(CameraOverlays),
          slots.default?.(),
        ]);
    },
  }) as unknown as SdkComponent<GoogleMapViewProps, DefaultSlot>;
}

/**
 * Google Maps 3D view (`Map3DElement`). Designs: Normal, Satellite, Hybrid.
 * Needs a map ID and the `maps3d` library from the alpha channel
 * (`map-id`, `version="alpha"`).
 */
export const GoogleMapView = defineGoogleMapView('GoogleMapView', '3d');

/** Google Maps 2D view (`google.maps.Map`). */
export const GoogleMapView2D = defineGoogleMapView('GoogleMapView2D', '2d');
