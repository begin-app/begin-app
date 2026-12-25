import {
  campusViewSchema,
  createCampusSchema,
  createPlaceSchema,
  placeViewSchema,
  searchCampusesQuerySchema,
  searchPlacesQuerySchema,
} from '@begin/validators';

export const PlaceSchema = placeViewSchema.openapi('Place');
export const CampusSchema = campusViewSchema.openapi('Campus');
export const CreatePlaceBodySchema = createPlaceSchema.openapi('CreatePlaceBody');
export const CreateCampusBodySchema = createCampusSchema.openapi('CreateCampusBody');
export const SearchPlacesQuery = searchPlacesQuerySchema;
export const SearchCampusesQuery = searchCampusesQuerySchema;
