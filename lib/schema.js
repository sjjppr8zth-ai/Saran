export const DEAL_CATEGORIES = [
  {id:'SALE', label:'خرید و فروش'},
  {id:'RENT', label:'رهن و اجاره'},
];

export const PROPERTY_TYPES = [
  {id:'RES_APT', label:'آپارتمان مسکونی'},
  {id:'OFFICE_APT', label:'آپارتمان اداری'},
  {id:'SHOP', label:'مغازه'},
  {id:'HOUSE', label:'منزل و مجموعه'},
  {id:'VILLA', label:'باغ و ویلا'},
];

export const ORIENTATIONS = [
  {id:'NORTH', label:'شمالی'},
  {id:'SOUTH', label:'جنوبی'},
  {id:'EAST', label:'شرقی'},
  {id:'WEST', label:'غربی'},
  {id:'NA', label:'نامشخص'},
];

export const CUSTOMER_GOALS = [
  {id:'CONSUMER', label:'مصرف‌کننده'},
  {id:'INVESTOR', label:'سرمایه‌گذار'},
  {id:'BUILDER', label:'سازنده'},
];

export const CUSTOMER_TYPES = [
  {id:'REAL', label:'خریدار/مستاجر واقعی'},
  {id:'COLLEAGUE', label:'همکار'},
  {id:'UNKNOWN', label:'نامعلوم'},
];

export const SHOP_TYPES = [
  {id:'RETAIL', label:'فروشگاهی'},
  {id:'OFFICE', label:'اداری'},
  {id:'SERVICE', label:'خدماتی'},
  {id:'OTHER', label:'سایر'},
];

export const HVAC_TYPES = [
  {id:'COOLER', label:'کولر'},
  {id:'PACKAGE', label:'پکیج'},
  {id:'CENTRAL', label:'تهویه مرکزی'},
  {id:'OTHER', label:'سایر'},
];

export function labelOf(list, id, fallback='—'){
  return (list.find(x=>x.id===id)||{}).label || fallback;
}
