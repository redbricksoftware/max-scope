export enum AgeLevelENUM {
  EXPLORER = '6-9',
  INVESTIGATOR = '10-13',
  SCIENTIST = '14+',
}

export enum AuthProviderENUM {
  PASSWORD = 'password',
  GOOGLE = 'google',
  APPLE = 'apple',
  CLASSROOM_CODE = 'classroom_code',
}

export enum PlatformENUM {
  DESKTOP_MAC = 'desktop-mac',
  DESKTOP_WIN = 'desktop-win',
  IOS = 'ios',
  ANDROID = 'android',
  WEB = 'web',
}

export enum OrganizationTypeENUM {
  PERSONAL = 'personal',
  FAMILY = 'family',
  CLASSROOM = 'classroom',
  SCHOOL = 'school',
}

export enum PlanTierENUM {
  FREE_STARTER = 'free_starter',
  FAMILY = 'family',
  CLASSROOM = 'classroom',
  SCHOOL = 'school',
}

export enum RoleENUM {
  PLATFORM_ADMIN = 'PLATFORM_ADMIN',
  ORG_OWNER = 'ORG_OWNER',
  EDUCATOR = 'EDUCATOR',
  EXPLORER = 'EXPLORER',
}

export enum PermissionENUM {
  // Organization & profiles
  ORG_READ = 'ORG_READ',
  ORG_UPDATE = 'ORG_UPDATE',
  ORG_MANAGE_MEMBERS = 'ORG_MANAGE_MEMBERS',
  ORG_MANAGE_PROFILES = 'ORG_MANAGE_PROFILES',
  ORG_MANAGE_JOIN_CODES = 'ORG_MANAGE_JOIN_CODES',

  // Quests
  QUEST_READ = 'QUEST_READ',
  QUEST_CREATE = 'QUEST_CREATE',
  QUEST_UPDATE = 'QUEST_UPDATE',
  QUEST_DELETE = 'QUEST_DELETE',
  QUEST_IMPORT_EXPORT = 'QUEST_IMPORT_EXPORT',
  QUEST_CONFIGURE = 'QUEST_CONFIGURE',
  QUEST_SHARE = 'QUEST_SHARE',
  QUEST_PROGRESS_WRITE = 'QUEST_PROGRESS_WRITE',

  // Specimens & sync
  SPECIMEN_READ = 'SPECIMEN_READ',
  SPECIMEN_WRITE = 'SPECIMEN_WRITE',
  SPECIMEN_DELETE = 'SPECIMEN_DELETE',
  SYNC_READ = 'SYNC_READ',
  SYNC_WRITE = 'SYNC_WRITE',

  // Media
  MEDIA_UPLOAD = 'MEDIA_UPLOAD',
  MEDIA_READ = 'MEDIA_READ',
  MEDIA_DELETE = 'MEDIA_DELETE',

  // AI
  AI_IDENTIFY = 'AI_IDENTIFY',
  AI_FOLLOW_UP = 'AI_FOLLOW_UP',
  AI_VERIFY_QUEST = 'AI_VERIFY_QUEST',
  AI_GENERATE_QUEST = 'AI_GENERATE_QUEST',

  // Billing
  BILLING_READ = 'BILLING_READ',
  BILLING_MANAGE = 'BILLING_MANAGE',

  // MCP & Platform
  MCP_EDUCATOR = 'MCP_EDUCATOR',
  MCP_PLATFORM_ADMIN = 'MCP_PLATFORM_ADMIN',
  PLATFORM_ADMIN_READ = 'PLATFORM_ADMIN_READ',
}

export enum QuestCategoryENUM {
  KITCHEN = 'kitchen',
  NATURE = 'nature',
  MATERIALS = 'materials',
  CRAFT = 'craft',
  WATER = 'water',
  EARTH = 'earth',
  BIOLOGY = 'biology',
  TECH = 'tech',
  FORENSICS = 'forensics',
  OPTICS = 'optics',
  CUSTOM = 'custom',
}

export enum QuestDifficultyENUM {
  ALL = 'all',
  AGE_6_9 = '6-9',
  AGE_10_13 = '10-13',
  AGE_14_PLUS = '14+',
}

export enum QuestSourceENUM {
  BUILT_IN = 'built-in',
  LOCAL_CUSTOM = 'local-custom',
  IMPORTED = 'imported',
  CLOUD_ORG = 'cloud-org',
  CLOUD_LIBRARY = 'cloud-library',
}

export enum QuestConflictStrategyENUM {
  UPDATE = 'update',
  COPY = 'copy',
  SKIP = 'skip',
}

export enum MediaKindENUM {
  PHOTO = 'photo',
  VIDEO = 'video',
  THUMBNAIL = 'thumbnail',
  DERIVATIVE_AI = 'derivative_ai',
}

export enum MediaStatusENUM {
  PENDING = 'pending',
  READY = 'ready',
  FAILED = 'failed',
  DELETED = 'deleted',
}

export enum HostedAiTierENUM {
  FAST = 'fast',
  DEEP = 'deep',
}

export enum AiConfidenceENUM {
  HIGH = 'high',
  MEDIUM = 'medium',
  LOW = 'low',
}

export enum BillingProviderENUM {
  NONE = 'none',
  STRIPE = 'stripe',
  REVENUECAT_APPLE = 'revenuecat_apple',
  REVENUECAT_GOOGLE = 'revenuecat_google',
  INVOICE = 'invoice',
}

export enum SubscriptionStatusENUM {
  TRIALING = 'trialing',
  ACTIVE = 'active',
  PAST_DUE = 'past_due',
  CANCELED = 'canceled',
  EXPIRED = 'expired',
}

export enum SyncOperationENUM {
  UPSERT_SPECIMEN = 'upsert_specimen',
  DELETE_SPECIMEN = 'delete_specimen',
  UPSERT_QUEST = 'upsert_quest',
  DELETE_QUEST = 'delete_quest',
  UPDATE_QUEST_CONFIG = 'update_quest_config',
  SET_QUEST_PROGRESS = 'set_quest_progress',
}

export enum SupportedLocaleENUM {
  EN = 'en',
  ZH = 'zh',
  HI = 'hi',
  ES = 'es',
  AR = 'ar',
  FR = 'fr',
  BN = 'bn',
  PT = 'pt',
  RU = 'ru',
  UR = 'ur',
}
