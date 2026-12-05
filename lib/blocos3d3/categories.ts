// Blocos 3D 3.0 · categoria do objeto → classe IFC, tipo pré-definido e camada.
//
// A leitura da foto (reading.ts) escolhe a categoria; daqui sai o que o IFC
// grava (IfcFurniture CHAIR, IfcSanitaryTerminal WASHHANDBASIN…) e a camada
// (Tag no SketchUp, Layer no DXF). Enumerações do IFC4 ADD2 TC1 (buildingSMART).
// Isomórfico: o IFC é escrito no navegador, na hora do download.

export type BlockCategory =
  | 'cadeira' | 'poltrona' | 'sofa' | 'mesa' | 'escrivaninha' | 'cama' | 'armario' | 'estante'
  | 'luminaria' | 'louca' | 'eletro' | 'vegetacao' | 'decoracao' | 'outro'

export type IfcClass = 'IfcFurniture' | 'IfcSanitaryTerminal' | 'IfcLightFixture' | 'IfcElectricAppliance' | 'IfcBuildingElementProxy'

export interface CategoryInfo {
  label: string
  ifcClass: IfcClass
  /** Tipo pré-definido padrão da classe (o específico pode vir da leitura). */
  predefined: string
  /** Camada (Tag do SketchUp, layer do DXF). */
  layer: string
}

export const CATEGORIES: Record<BlockCategory, CategoryInfo> = {
  cadeira:      { label: 'Cadeira',      ifcClass: 'IfcFurniture',            predefined: 'CHAIR',      layer: 'MOB-ASSENTOS' },
  poltrona:     { label: 'Poltrona',     ifcClass: 'IfcFurniture',            predefined: 'CHAIR',      layer: 'MOB-ASSENTOS' },
  sofa:         { label: 'Sofá',         ifcClass: 'IfcFurniture',            predefined: 'SOFA',       layer: 'MOB-ASSENTOS' },
  mesa:         { label: 'Mesa',         ifcClass: 'IfcFurniture',            predefined: 'TABLE',      layer: 'MOB-MESAS' },
  escrivaninha: { label: 'Escrivaninha', ifcClass: 'IfcFurniture',            predefined: 'DESK',       layer: 'MOB-MESAS' },
  cama:         { label: 'Cama',         ifcClass: 'IfcFurniture',            predefined: 'BED',        layer: 'MOB-CAMAS' },
  armario:      { label: 'Armário',      ifcClass: 'IfcFurniture',            predefined: 'USERDEFINED', layer: 'MOB-ARMARIOS' },
  estante:      { label: 'Estante',      ifcClass: 'IfcFurniture',            predefined: 'SHELF',      layer: 'MOB-ARMARIOS' },
  luminaria:    { label: 'Luminária',    ifcClass: 'IfcLightFixture',         predefined: 'NOTDEFINED', layer: 'ILUMINACAO' },
  louca:        { label: 'Louça e metal', ifcClass: 'IfcSanitaryTerminal',    predefined: 'NOTDEFINED', layer: 'LOUCAS-METAIS' },
  eletro:       { label: 'Eletro',       ifcClass: 'IfcElectricAppliance',    predefined: 'NOTDEFINED', layer: 'ELETRO' },
  vegetacao:    { label: 'Vegetação',    ifcClass: 'IfcFurniture',            predefined: 'USERDEFINED', layer: 'VEGETACAO' },
  decoracao:    { label: 'Decoração',    ifcClass: 'IfcFurniture',            predefined: 'USERDEFINED', layer: 'DECORACAO' },
  outro:        { label: 'Objeto',       ifcClass: 'IfcBuildingElementProxy', predefined: 'NOTDEFINED', layer: 'OBJETOS' },
}

/** Tipos pré-definidos válidos por classe (IFC4). */
export const IFC_PREDEFINED: Record<IfcClass, readonly string[]> = {
  IfcFurniture: ['CHAIR', 'TABLE', 'DESK', 'BED', 'FILECABINET', 'SHELF', 'SOFA', 'USERDEFINED', 'NOTDEFINED'],
  IfcSanitaryTerminal: ['BATH', 'BIDET', 'CISTERN', 'SHOWER', 'SINK', 'SANITARYFOUNTAIN', 'TOILETPAN', 'URINAL', 'WASHHANDBASIN', 'WCSEAT', 'USERDEFINED', 'NOTDEFINED'],
  IfcLightFixture: ['POINTSOURCE', 'DIRECTIONSOURCE', 'SECURITYLIGHTING', 'USERDEFINED', 'NOTDEFINED'],
  IfcElectricAppliance: [
    'DISHWASHER', 'ELECTRICCOOKER', 'FREESTANDINGELECTRICHEATER', 'FREESTANDINGFAN', 'FREESTANDINGWATERHEATER',
    'FREESTANDINGWATERCOOLER', 'FREEZER', 'FRIDGE_FREEZER', 'HANDDRYER', 'KITCHENMACHINE', 'MICROWAVE',
    'PHOTOCOPIER', 'REFRIGERATOR', 'TUMBLEDRYER', 'VENDINGMACHINE', 'WASHINGMACHINE', 'USERDEFINED', 'NOTDEFINED',
  ],
  IfcBuildingElementProxy: ['COMPLEX', 'ELEMENT', 'PARTIAL', 'PROVISIONFORVOID', 'PROVISIONFORSPACE', 'USERDEFINED', 'NOTDEFINED'],
}

export function isCategory(v: unknown): v is BlockCategory {
  return typeof v === 'string' && v in CATEGORIES
}

/** Tipo pré-definido final: o da leitura se for válido para a classe, senão o padrão. */
export function predefinedFor(category: BlockCategory, fromReading?: string | null): string {
  const info = CATEGORIES[category]
  const want = typeof fromReading === 'string' ? fromReading.trim().toUpperCase() : ''
  return want && IFC_PREDEFINED[info.ifcClass].includes(want) ? want : info.predefined
}
