import React, { useRef, useState } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import type { BoundingBox } from '@/types/inspection';

const clamp = (value: number) => Math.max(0, Math.min(1, value));

/** The parent frame must have the exact aspect ratio of the evidence image. */
export function AnnotationDrawLayer({ onDraw }: { onDraw: (box: BoundingBox) => void }) {
  const size = useRef({ width: 1, height: 1 });
  const origin = useRef({ x: 0, y: 0 });
  const latest = useRef<BoundingBox | null>(null);
  const callback = useRef(onDraw);
  callback.current = onDraw;
  const [preview, setPreview] = useState<BoundingBox | null>(null);
  const responder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (event) => {
      origin.current = { x: clamp(event.nativeEvent.locationX / size.current.width), y: clamp(event.nativeEvent.locationY / size.current.height) };
      latest.current = null;
      setPreview(null);
    },
    onPanResponderMove: (_, gesture) => {
      const endX = clamp(origin.current.x + gesture.dx / size.current.width);
      const endY = clamp(origin.current.y + gesture.dy / size.current.height);
      const box = { x: Math.min(origin.current.x, endX), y: Math.min(origin.current.y, endY), width: Math.abs(endX - origin.current.x), height: Math.abs(endY - origin.current.y) };
      latest.current = box;
      setPreview(box);
    },
    onPanResponderRelease: () => {
      const box = latest.current;
      if (box && box.width >= .01 && box.height >= .01) callback.current(box);
      latest.current = null;
      setPreview(null);
    },
    onPanResponderTerminate: () => { latest.current = null; setPreview(null); },
  })).current;
  return <View testID="annotation-draw-layer" style={StyleSheet.absoluteFill} onLayout={(event) => { size.current = event.nativeEvent.layout; }} {...responder.panHandlers}>
    {preview && <View pointerEvents="none" style={{ position: 'absolute', left: `${preview.x * 100}%`, top: `${preview.y * 100}%`, width: `${preview.width * 100}%`, height: `${preview.height * 100}%`, borderWidth: 2, borderColor: '#f59e0b' }} />}
  </View>;
}
