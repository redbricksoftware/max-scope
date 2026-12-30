import { STARTER_QUESTS } from '../starter-quests';
import type { Quest, QuestWithProgress } from '../types';
import type { SupportedLocale } from './types';

export interface QuestStepTranslation {
  prompt: string;
  hint: string;
}

export interface QuestTranslation {
  title: string;
  description: string;
  badgeLabel: string;
  steps: Record<string, QuestStepTranslation>;
}

type NonEnglishLocale = Exclude<SupportedLocale, 'en'>;

export const STARTER_QUEST_TRANSLATIONS: Record<NonEnglishLocale, Record<string, QuestTranslation>> = {
  zh: {
    'kitchen-lab': {
      title: '厨房实验室',
      description: '发现日常食物中隐藏的晶体、微小气泡和奇妙纹理。',
      badgeLabel: '厨房探索家',
      steps: {
        'kitchen-crystals': {
          prompt: '近距离寻找食盐或白糖晶体',
          hint: '在深色纸上撒一点点，让闪亮的立方体或颗粒形状更清晰。'
        },
        'kitchen-pores': {
          prompt: '观察面包或干净海绵上的小孔',
          hint: '把显微镜稳稳停在表面上方，微调焦距直到孔洞边缘变清晰。'
        },
        'kitchen-spice': {
          prompt: '放大观察胡椒粉或其他干香料',
          hint: '试试碎黑胡椒、肉桂粉或牛至叶，看看粗糙凸起或彩色薄片。'
        },
        'kitchen-peel': {
          prompt: '检查柑橘皮或苹果皮上的小凹点',
          hint: '仔细看水果外皮上的微小圆坑或蜡质光泽。'
        }
      }
    },
    'backyard-plants': {
      title: '后院与植物',
      description: '探索叶片脉络、花朵结构、粗糙树皮和泥土颗粒。',
      badgeLabel: '自然侦探',
      steps: {
        'plants-veins': {
          prompt: '找到叶片上分叉的叶脉',
          hint: '把叶子翻到背面，凸起的叶脉更清楚，试试从侧面打光。'
        },
        'plants-flower': {
          prompt: '放大观察花瓣或花蕊花粉',
          hint: '轻轻对焦毛茸茸的黄色花心，或彩色花瓣上的柔软纹路。'
        },
        'plants-bark': {
          prompt: '观察树皮或小树枝的粗糙纹理',
          hint: '寻找小裂缝、鳞片状表层，或生长在表面的彩色地衣。'
        },
        'plants-soil': {
          prompt: '比较沙粒、泥土或小石子',
          hint: '在白纸上放一点点，更容易发现闪亮的石英粒和深色植物碎屑。'
        }
      }
    },
    'everyday-materials': {
      title: '日常材料',
      description: '在高倍放大下看看衣服、纸张、硬币和魔术贴的构造。',
      badgeLabel: '材料观察员',
      steps: {
        'materials-fabric': {
          prompt: '检查衣物或毛巾中的编织纤维',
          hint: '把布拉平，看看交叉的线圈或毛茸茸的捻合纤维。'
        },
        'materials-paper': {
          prompt: '近距离观察撕开的纸纤维',
          hint: '撕下一小条笔记本纸或纸巾，对准毛茸茸的边缘观察。'
        },
        'materials-coin': {
          prompt: '检查硬币上的纹路或文字雕刻',
          hint: '稍微倾斜显微镜灯光，凸起的字母、划痕和边缘凹槽会更明显。'
        },
        'materials-velcro': {
          prompt: '找到魔术贴上的小钩子或绒毛圈',
          hint: '先看较硬的那一面，寻找一排排弯曲的微型塑料钩！'
        }
      }
    },
    'print-craft': {
      title: '印刷与手工',
      description: '揭开书本、铅笔和手工材料中隐藏的网点、层次与质感。',
      badgeLabel: '印刷调查员',
      steps: {
        'craft-ink-dots': {
          prompt: '在书本、杂志或包装盒上找印刷油墨点',
          hint: '看看纯色区域或图片——许多打印机混合青、品红、黄、黑四色小点！'
        },
        'craft-graphite': {
          prompt: '放大观察画在纸上的铅笔线条',
          hint: '用石墨铅笔涂一块深色区域，注意闪着银色光泽的小薄片。'
        },
        'craft-yarn': {
          prompt: '观察捻在一起的线、毛线或绳子',
          hint: '对焦散开的线头，数一数有多少根更细的纤维绞在一起。'
        },
        'craft-cardboard': {
          prompt: '查看瓦楞纸板的切面边缘',
          hint: '将镜头正对侧面，可以看到夹在平整纸层之间的波浪形夹层。'
        }
      }
    }
  },
  hi: {
    'kitchen-lab': {
      title: 'रसोई प्रयोगशाला',
      description: 'रोज़मर्रा के खाने में छिपे क्रिस्टल, नन्हे बुलबुले और अनोखे पैटर्न खोजें।',
      badgeLabel: 'रसोई खोजकर्ता',
      steps: {
        'kitchen-crystals': {
          prompt: 'नमक या चीनी के क्रिस्टल करीब से खोजें',
          hint: 'गहरे रंग के कागज़ पर चुटकी भर डालें ताकि चमकदार चौकोर दाने साफ़ दिखें।'
        },
        'kitchen-pores': {
          prompt: 'ब्रेड या साफ़ रसोई स्पंज के छोटे छेद देखें',
          hint: 'माइक्रोस्कोप को सतह के ठीक ऊपर स्थिर रखें और किनारों के साफ़ होने तक फ़ोकस करें।'
        },
        'kitchen-spice': {
          prompt: 'काली मिर्च या किसी सूखे मसाले पर ज़ूम करें',
          hint: 'कुटी काली मिर्च, दालचीनी या अजवायन में खुरदुरे उभार और रंगीन कण देखें।'
        },
        'kitchen-peel': {
          prompt: 'संतरे, नींबू या सेब के छिलके की बनावट देखें',
          hint: 'फल की बाहरी सतह पर बने नन्हे गड्ढों या मोम जैसी चमक को ध्यान से देखें।'
        }
      }
    },
    'backyard-plants': {
      title: 'आँगन और पौधे',
      description: 'पत्तियों की नसों, फूलों की बनावट, खुरदुरी छाल और मिट्टी के कणों की खोज करें।',
      badgeLabel: 'प्रकृति जासूस',
      steps: {
        'plants-veins': {
          prompt: 'पत्ती पर फैली हुई नसें खोजें',
          hint: 'पत्ती को उल्टा करें ताकि उभरी नसें साफ़ दिखें, और किनारे से रोशनी डालें।'
        },
        'plants-flower': {
          prompt: 'फूल की पंखुड़ी या बीच के पराग पर ज़ूम करें',
          hint: 'नरम पीले केंद्र या रंगीन पंखुड़ी की हल्की लकीरों पर धीरे-धीरे फ़ोकस करें।'
        },
        'plants-bark': {
          prompt: 'पेड़ की छाल या टहनी की खुरदुरी दरारें देखें',
          hint: 'छोटी दरारें, परतें या सतह पर उगे रंगीन लाइकेन के धब्बे देखें।'
        },
        'plants-soil': {
          prompt: 'रेत, मिट्टी या छोटे कंकड़ों की तुलना करें',
          hint: 'सफ़ेद कागज़ पर थोड़ी मिट्टी रखें ताकि चमकदार क्वार्ट्ज़ और गहरे तिनके दिखें।'
        }
      }
    },
    'everyday-materials': {
      title: 'रोज़मर्रा की सामग्री',
      description: 'देखें कि कपड़े, कागज़, सिक्के और वेल्क्रो सूक्ष्म स्तर पर कैसे बने हैं।',
      badgeLabel: 'सामग्री खोजकर्ता',
      steps: {
        'materials-fabric': {
          prompt: 'कपड़े या तौलिये के बुने हुए धागे देखें',
          hint: 'कपड़े को सीधा खींचें और आड़े-तिरछे बुने रेशे और फंदे देखें।'
        },
        'materials-paper': {
          prompt: 'फटे हुए कागज़ के किनारों के रेशे देखें',
          hint: 'नोटबुक के कागज़ या टिशू को फाड़ें और रोएंदार किनारे पर फ़ोकस करें।'
        },
        'materials-coin': {
          prompt: 'सिक्के की धारियों या उभरे अक्षरों को देखें',
          hint: 'रोशनी को हल्का तिरछा करें ताकि उभरे अक्षर, खरोंच और खांचे स्पष्ट दिखें।'
        },
        'materials-velcro': {
          prompt: 'वेल्क्रो पर नन्हे हुक या नरम लूप खोजें',
          hint: 'पहले सख़्त हिस्से को देखें ताकि प्लास्टिक के छोटे मुड़े हुक की कतारें दिखें!'
        }
      }
    },
    'print-craft': {
      title: 'प्रिंट और कला',
      description: 'किताबों, पेंसिल और क्राफ्ट सामग्री में छिपे रंगीन बिंदु और परतें खोजें।',
      badgeLabel: 'प्रिंट अन्वेषक',
      steps: {
        'craft-ink-dots': {
          prompt: 'किताब, पत्रिका या डिब्बे पर छपी स्याही के बिंदु खोजें',
          hint: 'रंगीन हिस्से को देखें — प्रिंटर सियान, मैजेंटा, पीले और काले बिंदु मिलाते हैं!'
        },
        'craft-graphite': {
          prompt: 'कागज़ पर खींची पेंसिल की लकीर पर ज़ूम करें',
          hint: 'ग्रेफ़ाइट पेंसिल से गहरा भाग रंगें और चमकदार चाँदी जैसे कण देखें।'
        },
        'craft-yarn': {
          prompt: 'मुड़े हुए धागे, ऊन या रस्सी को देखें',
          hint: 'खुलते हुए सिरे पर फ़ोकस करके गिनें कि कितने पतले रेशे आपस में लिपटे हैं।'
        },
        'craft-cardboard': {
          prompt: 'नालीदार कार्डबोर्ड का कटा हुआ किनारा देखें',
          hint: 'लेंस को सीधे किनारे पर रखें ताकि दो समतल परतों के बीच लहरदार परत दिखे।'
        }
      }
    }
  },
  es: {
    'kitchen-lab': {
      title: 'Laboratorio de cocina',
      description: 'Descubre cristales ocultos, burbujas diminutas y patrones en alimentos cotidianos.',
      badgeLabel: 'Explorador de cocina',
      steps: {
        'kitchen-crystals': {
          prompt: 'Encuentra cristales de sal o azúcar de cerca',
          hint: 'Esparce una pizca sobre papel oscuro para que brillen sus formas cúbicas.'
        },
        'kitchen-pores': {
          prompt: 'Inspecciona los poros del pan o de una esponja limpia',
          hint: 'Sostén el microscopio firme sobre la superficie y enfoca los bordes de los huecos.'
        },
        'kitchen-spice': {
          prompt: 'Acerca la vista a pimienta u otra especia seca',
          hint: 'Prueba pimienta negra molida, canela u orégano para ver escamas y bultos.'
        },
        'kitchen-peel': {
          prompt: 'Examina la piel con hoyuelos de un cítrico o una manzana',
          hint: 'Fíjate en los diminutos hoyuelos redondos o el brillo ceroso de la cáscara.'
        }
      }
    },
    'backyard-plants': {
      title: 'Patio y plantas',
      description: 'Explora nervaduras de hojas, pétalos, corteza áspera y granos de tierra.',
      badgeLabel: 'Detective de la naturaleza',
      steps: {
        'plants-veins': {
          prompt: 'Encuentra nervaduras ramificadas en una hoja',
          hint: 'Voltea la hoja boca abajo para ver las venas en relieve con luz lateral.'
        },
        'plants-flower': {
          prompt: 'Acerca un pétalo de flor o el polen del centro',
          hint: 'Enfoca con cuidado el centro amarillo o las suaves crestas del pétalo.'
        },
        'plants-bark': {
          prompt: 'Inspecciona los pliegues ásperos de la corteza de un árbol',
          hint: 'Busca grietas diminutas, escamas o manchas coloridas de liquen.'
        },
        'plants-soil': {
          prompt: 'Compara granos de arena, tierra o piedrecitas',
          hint: 'Coloca una pizca sobre papel blanco para distinguir motas brillantes de cuarzo.'
        }
      }
    },
    'everyday-materials': {
      title: 'Materiales cotidianos',
      description: 'Observa cómo están construidos la tela, el papel, las monedas y el velcro.',
      badgeLabel: 'Explorador de materiales',
      steps: {
        'materials-fabric': {
          prompt: 'Inspecciona los hilos tejidos de la ropa o una toalla',
          hint: 'Estira la tela y busca lazos entrecruzados o fibras retorcidas.'
        },
        'materials-paper': {
          prompt: 'Observa de cerca las fibras de papel rasgado',
          hint: 'Rasga una tira de papel o pañuelo y enfoca el borde peludo.'
        },
        'materials-coin': {
          prompt: 'Examina los relieves o grabados de una moneda',
          hint: 'Inclina ligeramente la luz para revelar letras, rayones y ranuras.'
        },
        'materials-velcro': {
          prompt: 'Encuentra los ganchos o lazos del velcro',
          hint: 'Revisa primero el lado rígido para descubrir filas de diminutos ganchos curvos.'
        }
      }
    },
    'print-craft': {
      title: 'Impresión y manualidades',
      description: 'Descubre los puntos secretos, capas y texturas en libros, lápices y cartón.',
      badgeLabel: 'Investigador gráfico',
      steps: {
        'craft-ink-dots': {
          prompt: 'Encuentra puntos diminutos de tinta en un libro o revista',
          hint: 'Observa un área de color: las impresoras mezclan puntos cian, magenta, amarillo y negro.'
        },
        'craft-graphite': {
          prompt: 'Acerca una línea de lápiz dibujada sobre papel',
          hint: 'Sombrea una zona oscura con lápiz y mira las escamas plateadas de grafito.'
        },
        'craft-yarn': {
          prompt: 'Inspecciona un hilo trenzado, lana o cuerda',
          hint: 'Enfoca un extremo deshilachado para contar cuántas hebras se entrelazan.'
        },
        'craft-cardboard': {
          prompt: 'Observa el borde cortado del cartón corrugado',
          hint: 'Apunta la lente de frente al borde para ver la capa ondulada interior.'
        }
      }
    }
  },
  ar: {
    'kitchen-lab': {
      title: 'مختبر المطبخ',
      description: 'اكتشف البلورات الخفية والفقاعات الصغيرة والأنماط المدهشة في الأطعمة اليومية.',
      badgeLabel: 'مستكشف المطبخ',
      steps: {
        'kitchen-crystals': {
          prompt: 'ابحث عن بلورات الملح أو السكر عن قرب',
          hint: 'انثر رشة صغيرة على ورقة داكنة لتبرز الأشكال المكعبة اللامعة.'
        },
        'kitchen-pores': {
          prompt: 'افحص الثقوب الصغيرة في الخبز أو إسفنجة نظيفة',
          hint: 'ثبّت المجهر فوق السطح مباشرة واضبط التركيز حتى تتضح حواف المسام.'
        },
        'kitchen-spice': {
          prompt: 'كبّر الفلفل أو نوعاً آخر من التوابل المجففة',
          hint: 'جرّب الفلفل الأسود المطحون أو القرفة أو الزعتر لملاحظة النتوءات والألوان.'
        },
        'kitchen-peel': {
          prompt: 'تفحّص قشرة الحمضيات أو التفاح عن قرب',
          hint: 'لاحظ الحفر الدائرية الصغيرة أو اللمعان الشمعي على سطح الفاكهة.'
        }
      }
    },
    'backyard-plants': {
      title: 'الحديقة والنباتات',
      description: 'استكشف عروق الأوراق وأجزاء الأزهار ولحاء الأشجار الخشن وحبيبات التربة.',
      badgeLabel: 'محقق الطبيعة',
      steps: {
        'plants-veins': {
          prompt: 'ابحث عن العروق المتفرعة في ورقة نبات',
          hint: 'اقلب الورقة على ظهرها لتظهر العروق البارزة بوضوح مع إضاءة جانبية.'
        },
        'plants-flower': {
          prompt: 'كبّر بتلة زهرة أو حبوب اللقاح في مركزها',
          hint: 'ركّز بلطف على المركز الأصفر الوبري أو الخطوط الناعمة في البتلة.'
        },
        'plants-bark': {
          prompt: 'افحص التجاعيد الخشنة للحاء شجرة أو غصن',
          hint: 'ابحث عن الشقوق الصغيرة أو القشور أو بقع الأشنات الملونة.'
        },
        'plants-soil': {
          prompt: 'قارن بين حبيبات الرمل أو التربة أو الحصى الصغيرة',
          hint: 'ضع كمية قليلة على ورقة بيضاء لتمييز حبيبات الكوارتز اللامعة.'
        }
      }
    },
    'everyday-materials': {
      title: 'المواد اليومية',
      description: 'شاهد كيف تُصنع الملابس والورق والعملات المعدنية وشريط الفيلكرو تحت التكبير.',
      badgeLabel: 'مستكشف المواد',
      steps: {
        'materials-fabric': {
          prompt: 'افحص الخيوط المنسوجة في الملابس أو المنشفة',
          hint: 'شدّ القماش قليلاً ولاحظ الحلقات المتقاطعة أو الألياف الملتفة.'
        },
        'materials-paper': {
          prompt: 'انظر عن قرب إلى ألياف الورق الممزق',
          hint: 'مزّق شريطاً صغيراً من ورقة أو منديل وركّز على الحافة الزغبية.'
        },
        'materials-coin': {
          prompt: 'تفحّص النقوش والحواف على عملة معدنية',
          hint: 'أمل إضاءة المجهر قليلاً لإبراز الحروف البارزة والخدوش والأخاديد.'
        },
        'materials-velcro': {
          prompt: 'ابحث عن الخطافات أو الحلقات في شريط الفيلكرو',
          hint: 'ابدأ بالجانب الخشن لتلاحظ صفوف الخطافات البلاستيكية المنحنية الصغيرة!'
        }
      }
    },
    'print-craft': {
      title: 'الطباعة والحرف',
      description: 'اكشف النقاط السرية والطبقات والملمس داخل الكتب وأقلام الرصاص والأدوات اليدوية.',
      badgeLabel: 'محقق الطباعة',
      steps: {
        'craft-ink-dots': {
          prompt: 'اعثر على نقاط الحبر الصغيرة في كتاب أو مجلة أو علبة',
          hint: 'انظر إلى منطقة ملونة؛ تمزج الطابعات نقاطاً سماوية وأرجوانية وصفراء وسوداء!'
        },
        'craft-graphite': {
          prompt: 'كبّر خط قلم رصاص مرسوم على الورق',
          hint: 'ظلّل بقعة داكنة بقلم الجرافيت ولاحظ القشور الفضية اللامعة.'
        },
        'craft-yarn': {
          prompt: 'افحص خيطاً مجدولاً أو صوفاً أو حبلاً',
          hint: 'ركّز على طرف منسل لعدّ الخيوط الدقيقة الملتفة معاً.'
        },
        'craft-cardboard': {
          prompt: 'انظر إلى الحافة المقصوصة للكرتون المموج',
          hint: 'وجّه العدسة مباشرة إلى الحافة لمشاهدة الطبقة المموجة في المنتصف.'
        }
      }
    }
  },
  fr: {
    'kitchen-lab': {
      title: 'Labo de cuisine',
      description: 'Découvre des cristaux cachés, des bulles minuscules et des motifs surprenants.',
      badgeLabel: 'Explorateur de cuisine',
      steps: {
        'kitchen-crystals': {
          prompt: 'Observe des cristaux de sel ou de sucre de près',
          hint: 'Saupoudre une pincée sur du papier foncé pour faire ressortir les cubes brillants.'
        },
        'kitchen-pores': {
          prompt: 'Inspecte les petits trous du pain ou d’une éponge propre',
          hint: 'Tiens le microscope bien stable et règle la netteté sur le bord des pores.'
        },
        'kitchen-spice': {
          prompt: 'Zoome sur du poivre ou une autre épice sèche',
          hint: 'Essaie le poivre moulu, la cannelle ou l’origan pour observer les paillettes.'
        },
        'kitchen-peel': {
          prompt: 'Examine la peau alvéolée d’un agrume ou d’une pomme',
          hint: 'Observe les minuscules creux ronds ou la brillance cireuse du fruit.'
        }
      }
    },
    'backyard-plants': {
      title: 'Jardin et plantes',
      description: 'Explore les nervures des feuilles, les fleurs, l’écorce et les grains de terre.',
      badgeLabel: 'Détective de la nature',
      steps: {
        'plants-veins': {
          prompt: 'Trouve les nervures ramifiées d’une feuille',
          hint: 'Retourne la feuille pour voir les nervures en relief avec un éclairage latéral.'
        },
        'plants-flower': {
          prompt: 'Zoome sur un pétale ou le pollen au centre d’une fleur',
          hint: 'Fais la mise au point sur le cœur duveteux ou les crêtes du pétale.'
        },
        'plants-bark': {
          prompt: 'Inspecte les reliefs rugueux d’une écorce d’arbre',
          hint: 'Cherche de petites fissures, des écailles ou des taches colorées de lichen.'
        },
        'plants-soil': {
          prompt: 'Compare des grains de sable, de terre ou de cailloux',
          hint: 'Place une pincée sur papier blanc pour repérer les grains brillants de quartz.'
        }
      }
    },
    'everyday-materials': {
      title: 'Matériaux du quotidien',
      description: 'Découvre comment les tissus, le papier, les pièces et le velcro sont construits.',
      badgeLabel: 'Éclaireur matériaux',
      steps: {
        'materials-fabric': {
          prompt: 'Inspecte les fils tissés d’un vêtement ou d’une serviette',
          hint: 'Tends le tissu à plat pour observer les boucles croisées et les fibres.'
        },
        'materials-paper': {
          prompt: 'Regarde de près les fibres d’un papier déchiré',
          hint: 'Déchire une bande de papier ou de mouchoir et observe le bord pelucheux.'
        },
        'materials-coin': {
          prompt: 'Examine les reliefs ou gravures d’une pièce de monnaie',
          hint: 'Incline légèrement la lumière pour révéler les lettres et les rayures.'
        },
        'materials-velcro': {
          prompt: 'Trouve les crochets ou boucles du velcro',
          hint: 'Regarde d’abord le côté rigide pour voir les rangées de petits crochets courbés.'
        }
      }
    },
    'print-craft': {
      title: 'Impression et bricolage',
      description: 'Découvre les points d’encre, les couches et les textures cachées dans les livres.',
      badgeLabel: 'Enquêteur graphique',
      steps: {
        'craft-ink-dots': {
          prompt: 'Trouve les points d’encre d’un livre, magazine ou carton',
          hint: 'Regarde une zone colorée : les imprimantes mélangent cyan, magenta, jaune et noir !'
        },
        'craft-graphite': {
          prompt: 'Zoome sur un trait de crayon sur du papier',
          hint: 'Colorie une zone foncée au crayon graphite et observe les paillettes argentées.'
        },
        'craft-yarn': {
          prompt: 'Inspecte un fil torsadé, de la laine ou une ficelle',
          hint: 'Concentre-toi sur une extrémité effilochée pour compter les brins.'
        },
        'craft-cardboard': {
          prompt: 'Regarde le bord coupé d’un carton ondulé',
          hint: 'Vise la tranche pour voir la couche ondulée entre les feuilles plates.'
        }
      }
    }
  },
  bn: {
    'kitchen-lab': {
      title: 'রান্নাঘর ল্যাব',
      description: 'প্রতিদিনের খাবারে লুকিয়ে থাকা স্ফটিক, ক্ষুদ্র বুদবুদ ও অবাক করা নকশা খুঁজে বের করো।',
      badgeLabel: 'রান্নাঘর অভিযাত্রী',
      steps: {
        'kitchen-crystals': {
          prompt: 'লবণ বা চিনির স্ফটিক কাছ থেকে খুঁজে দেখো',
          hint: 'গাঢ় রঙের কাগজে সামান্য ছিটিয়ে দাও যেন চকচকে ঘনক আকার স্পষ্ট দেখা যায়।'
        },
        'kitchen-pores': {
          prompt: 'পাউরুটি বা পরিষ্কার স্পঞ্জের ছোট ছিদ্র দেখো',
          hint: 'মাইক্রোস্কোপ স্থির রেখে ছিদ্রের কিনারা স্পষ্ট না হওয়া পর্যন্ত ফোকাস ঠিক করো।'
        },
        'kitchen-spice': {
          prompt: 'গোলমরিচ বা অন্য শুকনো মশলায় জুম করো',
          hint: 'গুঁড়ো গোলমরিচ, দারুচিনি বা অরেগানোতে খসখসে দানা ও রঙিন আঁশ দেখো।'
        },
        'kitchen-peel': {
          prompt: 'লেবু/কমলা বা আপেলের খোসার সূক্ষ্ম গর্ত দেখো',
          hint: 'ফলের বাইরের পৃষ্ঠের ছোট গোল গর্ত বা মোমের মতো চকচকে ভাব লক্ষ্য করো।'
        }
      }
    },
    'backyard-plants': {
      title: 'বাগান ও উদ্ভিদ',
      description: 'পাতার শিরা, ফুলের গঠন, গাছের খসখসে ছাল ও মাটির কণা অনুসন্ধান করো।',
      badgeLabel: 'প্রকৃতি গোয়েন্দা',
      steps: {
        'plants-veins': {
          prompt: 'পাতায় শাখা-প্রশাখাযুক্ত শিরা খুঁজে বের করো',
          hint: 'পাতাটি উল্টে ধরলে উঁচু শিরা আরও স্পষ্ট দেখাবে; পাশ থেকে আলো দাও।'
        },
        'plants-flower': {
          prompt: 'ফুলের পাপড়ি বা মাঝখানের পরাগরেণুতে জুম করো',
          hint: 'নরম হলুদ কেন্দ্র বা রঙিন পাপড়ির সূক্ষ্ম ভাঁজে ধীরে ফোকাস করো।'
        },
        'plants-bark': {
          prompt: 'গাছের ছাল বা ডালের খসখসে খাঁজ দেখো',
          hint: 'ছোট ফাটল, আঁশের স্তর বা রঙিন লাইকেনের দাগ খুঁজে দেখো।'
        },
        'plants-soil': {
          prompt: 'বালি, মাটি বা ছোট নুড়ির কণা তুলনা করো',
          hint: 'সাদা কাগজে সামান্য রাখলে চকচকে কোয়ার্টজ কণা ও কালো অংশ আলাদা বোঝা যাবে।'
        }
      }
    },
    'everyday-materials': {
      title: 'নিত্যদিনের উপকরণ',
      description: 'উচ্চ বিবর্ধনে দেখো কাপড়, কাগজ, কয়েন ও ভেলক্রো কীভাবে তৈরি।',
      badgeLabel: 'উপকরণ অনুসন্ধানী',
      steps: {
        'materials-fabric': {
          prompt: 'কাপড় বা তোয়ালের বোনা সুতা পরীক্ষা করো',
          hint: 'কাপড়টি সমান করে টেনে ধরে আড়াআড়ি বোনা ফাঁস ও আঁশ দেখো।'
        },
        'materials-paper': {
          prompt: 'ছেঁড়া কাগজের কিনারার আঁশ কাছ থেকে দেখো',
          hint: 'নোটবুকের কাগজ বা টিস্যু সামান্য ছিঁড়ে রোমশ প্রান্তে ফোকাস করো।'
        },
        'materials-coin': {
          prompt: 'একটি মুদ্রার নকশা বা খোদাই দেখো',
          hint: 'আলো সামান্য কাত করলে উঁচু অক্ষর, আঁচড় ও খাঁজ আরও পরিষ্কার দেখা যায়।'
        },
        'materials-velcro': {
          prompt: 'ভেলক্রোর ছোট হুক বা নরম লুপ খুঁজে দেখো',
          hint: 'প্রথমে শক্ত পাশটি দেখে বাঁকানো ছোট প্লাস্টিক হুকের সারি খুঁজে নাও!'
        }
      }
    },
    'print-craft': {
      title: 'মুদ্রণ ও কারুকাজ',
      description: 'বই, পেন্সিল ও ক্রাফট উপকরণে লুকানো রঙিন বিন্দু, স্তর ও বুনন আবিষ্কার করো।',
      badgeLabel: 'মুদ্রণ গবেষক',
      steps: {
        'craft-ink-dots': {
          prompt: 'বই, ম্যাগাজিন বা বাক্সে ছাপার কালির বিন্দু খোঁজো',
          hint: 'রঙিন অংশে তাকাও — প্রিন্টার সায়ান, ম্যাজেন্টা, হলুদ ও কালো বিন্দু মেশায়!'
        },
        'craft-graphite': {
          prompt: 'কাগজে আঁকা পেন্সিলের দাগে জুম করো',
          hint: 'গ্রাফাইট পেন্সিল দিয়ে গাঢ় দাগ কেটে রুপালি চকচকে কণাগুলো লক্ষ্য করো।'
        },
        'craft-yarn': {
          prompt: 'পাকানো সুতা, উল বা দড়ি পরীক্ষা করো',
          hint: 'খোলা প্রান্তে ফোকাস করে গুনো কয়টি সরু সুতা একসাথে পাকানো আছে।'
        },
        'craft-cardboard': {
          prompt: 'ঢেউখেলানো কার্ডবোর্ডের কাটা কিনারা দেখো',
          hint: 'লেন্স সরাসরি পাশে ধরে সমতল স্তরের মাঝে ঢেউখেলানো স্তর দেখো।'
        }
      }
    }
  },
  pt: {
    'kitchen-lab': {
      title: 'Laboratório da cozinha',
      description: 'Descubra cristais escondidos, bolhas minúsculas e padrões nos alimentos.',
      badgeLabel: 'Explorador da cozinha',
      steps: {
        'kitchen-crystals': {
          prompt: 'Encontre cristais de sal ou açúcar bem de perto',
          hint: 'Espalhe uma pitada em papel escuro para destacar os cubos brilhantes.'
        },
        'kitchen-pores': {
          prompt: 'Inspecione os buraquinhos do pão ou de uma esponja limpa',
          hint: 'Segure o microscópio firme e ajuste o foco até as bordas ficarem nítidas.'
        },
        'kitchen-spice': {
          prompt: 'Aproxime em pimenta ou outro tempero seco',
          hint: 'Tente pimenta-do-reino moída, canela ou orégano para ver flocos e relevos.'
        },
        'kitchen-peel': {
          prompt: 'Examine a casca cheia de pontinhos de uma fruta cítrica ou maçã',
          hint: 'Observe as pequenas cavidades redondas ou o brilho ceroso da casca.'
        }
      }
    },
    'backyard-plants': {
      title: 'Quintal e plantas',
      description: 'Explore nervuras de folhas, flores, casca áspera e grãos de solo.',
      badgeLabel: 'Detetive da natureza',
      steps: {
        'plants-veins': {
          prompt: 'Encontre nervuras ramificadas em uma folha',
          hint: 'Vire a folha ao contrário para ver as veias elevadas com luz lateral.'
        },
        'plants-flower': {
          prompt: 'Dê zoom em uma pétala ou no pólen no centro da flor',
          hint: 'Foque suavemente no centro amarelo ou nas linhas delicadas da pétala.'
        },
        'plants-bark': {
          prompt: 'Inspecione as fendas ásperas da casca de uma árvore',
          hint: 'Procure rachaduras, camadas escamosas ou manchas coloridas de líquen.'
        },
        'plants-soil': {
          prompt: 'Compare grãos de areia, terra ou pedrinhas',
          hint: 'Coloque um pouco em papel branco para notar os grãos brilhantes de quartzo.'
        }
      }
    },
    'everyday-materials': {
      title: 'Materiais do dia a dia',
      description: 'Veja como roupas, papel, moedas e velcro são feitos em grande ampliação.',
      badgeLabel: 'Explorador de materiais',
      steps: {
        'materials-fabric': {
          prompt: 'Inspecione os fios entrelaçados de roupas ou toalha',
          hint: 'Estique o tecido e procure laços cruzados ou fibras torcidas.'
        },
        'materials-paper': {
          prompt: 'Olhe de perto as fibras do papel rasgado',
          hint: 'Rasgue uma tira de papel ou lenço e foque na borda felpuda.'
        },
        'materials-coin': {
          prompt: 'Examine os relevos ou gravações de uma moeda',
          hint: 'Incline um pouco a luz para revelar letras, riscos e ranhuras.'
        },
        'materials-velcro': {
          prompt: 'Encontre os ganchos ou laços do velcro',
          hint: 'Confira o lado rígido primeiro para ver fileiras de pequenos ganchos curvados.'
        }
      }
    },
    'print-craft': {
      title: 'Impressão e artesanato',
      description: 'Revele pontos secretos, camadas e texturas em livros, lápis e papelão.',
      badgeLabel: 'Investigador gráfico',
      steps: {
        'craft-ink-dots': {
          prompt: 'Encontre pontinhos de tinta em um livro, revista ou caixa',
          hint: 'Olhe para uma cor sólida — impressoras misturam ciano, magenta, amarelo e preto!'
        },
        'craft-graphite': {
          prompt: 'Aproxime em um traço de lápis no papel',
          hint: 'Pinte uma área escura com grafite e veja os flocos prateados brilharem.'
        },
        'craft-yarn': {
          prompt: 'Inspecione linha torcida, lã ou barbante',
          hint: 'Foque em uma ponta desfiada para contar quantos fios menores se torcem.'
        },
        'craft-cardboard': {
          prompt: 'Observe a borda cortada do papelão ondulado',
          hint: 'Aponte a lente para a lateral para ver a camada ondulada entre as folhas planas.'
        }
      }
    }
  },
  ru: {
    'kitchen-lab': {
      title: 'Кухонная лаборатория',
      description: 'Найди скрытые кристаллы, крошечные пузырьки и удивительные узоры в еде.',
      badgeLabel: 'Исследователь кухни',
      steps: {
        'kitchen-crystals': {
          prompt: 'Рассмотри кристаллы соли или сахара вблизи',
          hint: 'Насыпь щепотку на тёмную бумагу, чтобы блестящие кубики было лучше видно.'
        },
        'kitchen-pores': {
          prompt: 'Изучи мелкие поры в хлебе или чистой губке',
          hint: 'Держи микроскоп неподвижно над поверхностью и сфокусируйся на краях пор.'
        },
        'kitchen-spice': {
          prompt: 'Увеличь молотый перец или другую сухую специю',
          hint: 'Попробуй чёрный перец, корицу или орегано — обрати внимание на чешуйки и бугорки.'
        },
        'kitchen-peel': {
          prompt: 'Рассмотри пористую кожуру цитруса или яблока',
          hint: 'Ищи крошечные круглые ямки или восковой блеск на поверхности фрукта.'
        }
      }
    },
    'backyard-plants': {
      title: 'Двор и растения',
      description: 'Исследуй жилки листьев, строение цветов, грубую кору и крупинки земли.',
      badgeLabel: 'Детектив природы',
      steps: {
        'plants-veins': {
          prompt: 'Найди ветвящиеся жилки на листе',
          hint: 'Переверни лист обратной стороной — выпуклые жилки видны ещё лучше при боковом свете.'
        },
        'plants-flower': {
          prompt: 'Приблизь лепесток цветка или пыльцу в центре',
          hint: 'Осторожно сфокусируйся на пушистой жёлтой серединке или нежных складках лепестка.'
        },
        'plants-bark': {
          prompt: 'Рассмотри шероховатые гребни коры дерева или ветки',
          hint: 'Ищи мелкие трещинки, чешуйки и цветные пятна лишайника.'
        },
        'plants-soil': {
          prompt: 'Сравни песчинки, землю и мелкие камешки',
          hint: 'Насыпь немного на белую бумагу, чтобы заметить блестящий кварц и тёмные частички.'
        }
      }
    },
    'everyday-materials': {
      title: 'Обычные материалы',
      description: 'Узнай, как устроены ткань, бумага, монеты и липучка при сильном увеличении.',
      badgeLabel: 'Знаток материалов',
      steps: {
        'materials-fabric': {
          prompt: 'Рассмотри переплетённые нити одежды или полотенца',
          hint: 'Расправь ткань и найди перекрещивающиеся петли и пушистые волокна.'
        },
        'materials-paper': {
          prompt: 'Посмотри вблизи на волокна разорванной бумаги',
          hint: 'Оторви полоску тетрадного листа или салфетки и сфокусируйся на мохнатом крае.'
        },
        'materials-coin': {
          prompt: 'Изучи рельеф и надписи на монете',
          hint: 'Слегка наклони свет микроскопа, чтобы проявить буквы, царапины и канавки.'
        },
        'materials-velcro': {
          prompt: 'Найди крючки или петельки на липучке',
          hint: 'Сначала проверь жёсткую сторону, чтобы увидеть ряды изогнутых пластиковых крючков!'
        }
      }
    },
    'print-craft': {
      title: 'Печать и творчество',
      description: 'Открой тайные точки краски, слои и текстуры в книгах, карандашах и картоне.',
      badgeLabel: 'Исследователь печати',
      steps: {
        'craft-ink-dots': {
          prompt: 'Найди крошечные точки краски в книге, журнале или на коробке',
          hint: 'Посмотри на цветную область — принтеры смешивают голубые, пурпурные, жёлтые и чёрные точки!'
        },
        'craft-graphite': {
          prompt: 'Увеличь линию, нарисованную карандашом на бумаге',
          hint: 'Заштрихуй тёмный участок графитом и заметь серебристые блестящие чешуйки.'
        },
        'craft-yarn': {
          prompt: 'Изучи скрученную нить, пряжу или бечёвку',
          hint: 'Сфокусируйся на распушённом конце, чтобы сосчитать тонкие пряди.'
        },
        'craft-cardboard': {
          prompt: 'Посмотри на срез гофрированного картона',
          hint: 'Направь линзу прямо на торец, чтобы увидеть волнистый слой между плоскими листами.'
        }
      }
    }
  },
  ur: {
    'kitchen-lab': {
      title: 'کچن لیب',
      description: 'روزمرہ کھانوں میں چھپے کرسٹلز، ننھے بلبلے اور حیران کن نمونے دریافت کریں۔',
      badgeLabel: 'کچن کھوجی',
      steps: {
        'kitchen-crystals': {
          prompt: 'نمک یا چینی کے کرسٹلز قریب سے تلاش کریں',
          hint: 'گہرے رنگ کے کاغذ پر چٹکی بھر ڈالیں تاکہ چمکدار چوکور ذرے واضح نظر آئیں۔'
        },
        'kitchen-pores': {
          prompt: 'ڈبل روٹی یا صاف اسپنج کے چھوٹے سوراخوں کا معائنہ کریں',
          hint: 'مائیکروسکوپ کو سطح کے اوپر مضبوطی سے تھامیں اور کنارے واضح ہونے تک فوکس کریں۔'
        },
        'kitchen-spice': {
          prompt: 'کالی مرچ یا کسی اور خشک مصالحے پر زوم کریں',
          hint: 'پسی کالی مرچ، دار چینی یا اوریگانو پر کھردرے ابھار اور رنگین ذرات دیکھیں۔'
        },
        'kitchen-peel': {
          prompt: 'مالٹے، لیموں یا سیب کے چھلکے کے باریک گڑھوں کو دیکھیں',
          hint: 'پھل کی بیرونی سطح پر ننھے گول گڑھوں یا موم جیسی چمک کا مشاہدہ کریں۔'
        }
      }
    },
    'backyard-plants': {
      title: 'باغیچہ اور پودے',
      description: 'پتوں کی رگوں، پھولوں کی ساخت، درخت کی کھردری چھال اور مٹی کے ذرات کی کھوج کریں۔',
      badgeLabel: 'فطرت کا سراغ رساں',
      steps: {
        'plants-veins': {
          prompt: 'پتے پر پھیلی ہوئی رگیں تلاش کریں',
          hint: 'پتے کو الٹا کریں تاکہ ابھری رگیں صاف دکھیں اور ایک طرف سے روشنی ڈالیں۔'
        },
        'plants-flower': {
          prompt: 'پھول کی پتی یا درمیان کے پولن پر زوم کریں',
          hint: 'نرم پیلے مرکز یا رنگین پتی کی باریک لکیروں پر آہستہ سے فوکس کریں۔'
        },
        'plants-bark': {
          prompt: 'درخت کی چھال یا ٹہنی کی کھردری درزوں کو دیکھیں',
          hint: 'چھوٹی دراڑیں، چھلکوں کی تہیں یا رنگین لائیکن کے دھبے تلاش کریں۔'
        },
        'plants-soil': {
          prompt: 'ریت، مٹی یا چھوٹے کنکروں کا موازنہ کریں',
          hint: 'سفید کاغذ پر تھوڑی سی مٹی رکھیں تاکہ چمکدار کوارٹز ذرے واضح دکھیں۔'
        }
      }
    },
    'everyday-materials': {
      title: 'روزمرہ اشیاء',
      description: 'بڑی تکبیر کے نیچے دیکھیں کہ کپڑا، کاغذ، سکے اور ویلکرو کیسے بنے ہیں۔',
      badgeLabel: 'اشیاء کا کھوجی',
      steps: {
        'materials-fabric': {
          prompt: 'کپڑوں یا تولیے میں بنے ہوئے دھاگوں کا معائنہ کریں',
          hint: 'کپڑے کو سیدھا پھیلا کر ایک دوسرے کو کاٹتے پھندے اور ریشے دیکھیں۔'
        },
        'materials-paper': {
          prompt: 'پھٹے ہوئے کاغذ کے ریشوں کو قریب سے دیکھیں',
          hint: 'کاغذ یا ٹشو کا چھوٹا ٹکڑا پھاڑ کر روئیں دار کنارے پر فوکس کریں۔'
        },
        'materials-coin': {
          prompt: 'سکے کے ابھار اور کندہ کاری کا مشاہدہ کریں',
          hint: 'روشنی کو ہلکا ترچھا کریں تاکہ ابھرے حروف، خراشیں اور لکیریں نمایاں ہوں۔'
        },
        'materials-velcro': {
          prompt: 'ویلکرو پر ننھے ہکس یا نرم حلقے تلاش کریں',
          hint: 'پہلے سخت طرف دیکھیں تاکہ مڑے ہوئے پلاسٹک کے چھوٹے ہکس کی قطاریں نظر آئیں!'
        }
      }
    },
    'print-craft': {
      title: 'پرنٹ اور دستکاری',
      description: 'کتابوں، پنسلوں اور کرافٹ کے سامان میں چھپے باریک نقطے اور تہیں دریافت کریں۔',
      badgeLabel: 'پرنٹ محقق',
      steps: {
        'craft-ink-dots': {
          prompt: 'کتاب، میگزین یا ڈبے پر چھپائی کی سیاہی کے نقطے تلاش کریں',
          hint: 'کسی رنگین حصے کو دیکھیں — پرنٹر نیان، میجنٹا، پیلے اور کالے نقطے ملاتے ہیں!'
        },
        'craft-graphite': {
          prompt: 'کاغذ پر کھینچی پنسل کی لکیر پر زوم کریں',
          hint: 'گریفائٹ پنسل سے گہرا نشان بنائیں اور چمکتے چاندی جیسے ذرے دیکھیں۔'
        },
        'craft-yarn': {
          prompt: 'بٹے ہوئے دھاگے، اون یا ڈوری کا معائنہ کریں',
          hint: 'کھلے سرے پر فوکس کر کے گنیں کہ کتنی باریک تاریں آپس میں لپٹی ہیں۔'
        },
        'craft-cardboard': {
          prompt: 'لہردار گتے کا کٹا ہوا کنارہ دیکھیں',
          hint: 'لینز کو سیدھا کنارے پر رکھیں تاکہ ہموار تہوں کے درمیان لہردار تہہ نظر آئے۔'
        }
      }
    }
  }
};

/**
 * Returns a localized copy of a built-in quest. Custom quests (`builtIn === false`)
 * are returned untouched so teacher/user-written copy is never overwritten.
 */
export function localizeQuest(quest: Quest, locale: SupportedLocale): Quest {
  if (!quest.builtIn || locale === 'en') {
    return quest;
  }
  const translated = STARTER_QUEST_TRANSLATIONS[locale]?.[quest.id];
  if (!translated) {
    return quest;
  }
  return {
    ...quest,
    title: translated.title,
    description: translated.description,
    badgeLabel: translated.badgeLabel,
    steps: quest.steps.map((step) => {
      const stepTranslation = translated.steps[step.id];
      if (!stepTranslation) {
        return step;
      }
      return {
        ...step,
        prompt: stepTranslation.prompt,
        hint: stepTranslation.hint
      };
    })
  };
}

/**
 * Localizes a `QuestWithProgress` while preserving all progress records and IDs.
 */
export function localizeQuestWithProgress(
  quest: QuestWithProgress,
  locale: SupportedLocale
): QuestWithProgress {
  if (!quest.builtIn || locale === 'en') {
    return quest;
  }
  const localized = localizeQuest(quest, locale);
  return {
    ...quest,
    title: localized.title,
    description: localized.description,
    badgeLabel: localized.badgeLabel,
    steps: localized.steps
  };
}

/**
 * Returns all 4 built-in local starter quests localized for the specified locale.
 */
export function getLocalizedStarterQuests(locale: SupportedLocale): Quest[] {
  return STARTER_QUESTS.map((quest) => localizeQuest(quest, locale));
}
