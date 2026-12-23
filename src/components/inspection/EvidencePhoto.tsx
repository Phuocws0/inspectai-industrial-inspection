import React, { useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { DetectedDefect } from '@/types/inspection';
import { Button } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { useI18n } from '@/i18n/I18nProvider';

export function EvidencePhoto({ uri, defects, original = false }: { uri: string; defects: DetectedDefect[]; original?: boolean }) {
  const [ratio, setRatio] = useState(4 / 3);
  const [zoom, setZoom] = useState(1);
  const [frameWidth,setFrameWidth] = useState(0);
  const { colors } = useTheme();
  const { lang } = useI18n();
  React.useEffect(() => {
    let active = true;
    if (uri) Image.getSize(uri, (width, height) => { if (active && height) setRatio(width / height); });
    return () => { active = false; };
  }, [uri]);
  if (!uri) return <Text style={{ color: colors.mutedForeground }}>{lang === 'vi' ? 'Không có ảnh' : 'Image unavailable'}</Text>;
  return <View style={{width:'100%',gap:6}} onLayout={event=>setFrameWidth(event.nativeEvent.layout.width)}>
  <View style={{flexDirection:'row',gap:6}}><Button size="sm" variant="outline" disabled={zoom===1} onPress={()=>setZoom(1)}>1×</Button><Button size="sm" variant="outline" disabled={zoom===2} onPress={()=>setZoom(2)}>2×</Button></View>
  <ScrollView horizontal scrollEnabled={zoom>1} contentContainerStyle={{flexGrow:1}}><View style={{ width: frameWidth>0?frameWidth*zoom:200, aspectRatio: ratio, backgroundColor: colors.muted, overflow: 'hidden' }}>
    <Image resizeMode="contain" source={{ uri }} style={StyleSheet.absoluteFill} />
    {defects.map((defect) => {
      const box = original ? defect.original?.bbox : defect.localized === false ? null : defect.bbox;
      if (!box) return null;
      const color = defect.reviewState === 'rejected' ? '#64748b' : defect.isManual ? '#d97706' : '#dc2626';
      return <View key={defect.id} pointerEvents="none" style={{ position:'absolute', left:`${box.x*100}%`, top:`${box.y*100}%`, width:`${box.width*100}%`, height:`${box.height*100}%`, borderColor:color, borderWidth:2 }}>
        <Text numberOfLines={1} style={{ color: '#fff', backgroundColor: color, alignSelf: 'flex-start', fontSize: 10 }}>{original ? defect.original?.category : defect.label}</Text>
      </View>;
    })}
  </View></ScrollView></View>;
}
