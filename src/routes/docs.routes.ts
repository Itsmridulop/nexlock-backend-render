import { Router } from "express";
import swaggerUi from "swagger-ui-express";

const router = Router();

const swaggerDocument = {
  openapi: "3.0.0",
  info: {
    title: "NexLock API Documentation",
    version: "1.0.0",
    description: "Enterprise-grade Android device-locking financing platform backend API.",
  },
  servers: [
    {
      url: "http://localhost:5000",
      description: "Local Development Server",
    },
  ],
  tags: [
    { name: "Authentication", description: "Identity, OTP and MFA management" },
    { name: "Dealers", description: "Authorized dealer onboarding and performance CRUD" },
    { name: "Dealer Staff", description: "Dealer staff profile and permission management" }
  ],
  components: {
    securitySchemes: {
      BearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
      },
    },
    schemas: {
      ErrorResponse: {
        type: "object",
        properties: {
          success: { type: "boolean", example: false },
          message: { type: "string", example: "Error message detail" },
          errors: {
            type: "array",
            items: { type: "object" },
            example: [],
          },
          meta: {
            type: "object",
            properties: {
              requestId: { type: "string", example: "b2d354a1-893f-42e1-93bf-4389df034ad1" }
            }
          }
        },
      },
      Dealer: {
        type: "object",
        properties: {
          id: { type: "string", example: "39f02c4b-32bf-4d83-ba21-12c823019cf3" },
          tenantId: { type: "string", example: "tnt-001" },
          name: { type: "string", example: "Apex Mobiles" },
          contact: { type: "string", example: "Rajesh Kumar" },
          email: { type: "string", format: "email", example: "apex.mobiles@nexlock.io" },
          phone: { type: "string", example: "+91 9876543210" },
          city: { type: "string", example: "Mumbai" },
          state: { type: "string", example: "MH" },
          creditLimit: { type: "number", example: 500000 },
          availableCredit: { type: "number", example: 500000 },
          status: { type: "string", example: "active" },
          createdAt: { type: "string", format: "date-time" },
          updatedAt: { type: "string", format: "date-time" },
          deletedAt: { type: "string", format: "date-time", nullable: true },
          createdBy: { type: "string", nullable: true },
          updatedBy: { type: "string", nullable: true }
        }
      },
      DealerStaff: {
        type: "object",
        properties: {
          id: { type: "string", example: "45f02c4b-32bf-4d83-ba21-12c823019cf3" },
          dealerId: { type: "string", example: "DLR-0001" },
          tenantId: { type: "string", example: "tnt-001" },
          name: { type: "string", example: "Rohit Staff" },
          email: { type: "string", format: "email", example: "rohit.staff@nexlock.io" },
          status: { type: "string", example: "active" },
          permissions: {
            type: "array",
            items: { type: "string" },
            example: ["customer.read", "device.read"]
          },
          createdAt: { type: "string", format: "date-time" },
          updatedAt: { type: "string", format: "date-time" },
          deletedAt: { type: "string", format: "date-time", nullable: true }
        }
      }
    },
  },
  paths: {
    "/health": {
      get: {
        summary: "Check health status of the API server and database connection",
        responses: {
          200: {
            description: "Server is healthy",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Server is healthy" },
                    data: {
                      type: "object",
                      properties: {
                        status: { type: "string", example: "UP" },
                        database: { type: "string", example: "connected" },
                        timestamp: { type: "string", example: "2026-07-06T00:15:00.000Z" },
                      },
                    },
                    meta: {
                      type: "object",
                      properties: {
                        requestId: { type: "string", example: "b2d354a1-893f-42e1-93bf-4389df034ad1" }
                      }
                    }
                  },
                },
              },
            },
          },
          503: {
            description: "Database connection failed",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
          },
        },
      },
    },
    "/api/v1/auth/login": {
      post: {
        tags: ["Authentication"],
        summary: "Authenticate using email and password (MFA pre-auth step)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["email", "password"],
                properties: {
                  email: { type: "string", format: "email", example: "rohan.agarwal@nexlock.io" },
                  password: { type: "string", format: "password", example: "password123" },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Authentication verified, MFA required",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Credentials verified. MFA code required." },
                    data: {
                      type: "object",
                      properties: {
                        mfaRequired: { type: "boolean", example: true },
                        preAuthToken: { type: "string", example: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..." },
                        email: { type: "string", example: "rohan.agarwal@nexlock.io" },
                      },
                    },
                  },
                },
              },
            },
          },
          401: {
            description: "Invalid credentials",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
          },
        },
      },
    },
    "/api/v1/auth/mfa/verify": {
      post: {
        tags: ["Authentication"],
        summary: "Verify MFA OTP and obtain session Access & Refresh tokens",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["preAuthToken", "otp"],
                properties: {
                  preAuthToken: { type: "string", example: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..." },
                  otp: { type: "string", example: "123456" },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Verification successful, tokens generated",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Verification successful" },
                    data: {
                      type: "object",
                      properties: {
                        accessToken: { type: "string", example: "eyJhbGciOiJIUzI1Ni..." },
                        refreshToken: { type: "string", example: "e0ddb724-4f4a-4a24..." },
                        user: {
                          type: "object",
                          properties: {
                            id: { type: "string", example: "usr-uuid-1234" },
                            email: { type: "string", example: "rohan.agarwal@nexlock.io" },
                            name: { type: "string", example: "Rohan Agarwal" },
                            role: { type: "string", example: "Super Admin" },
                            permissions: { type: "array", items: { type: "string" }, example: ["dealer.read", "dealer.write"] },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          401: {
            description: "Invalid OTP code or pre-auth token",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
          },
        },
      },
    },
    "/api/v1/dealer-staff/login": {
      post: {
        tags: ["Authentication"],
        summary: "Authenticate Dealer Staff using store credentials",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["email", "password"],
                properties: {
                  email: { type: "string", format: "email", example: "staff@dealerstore.com" },
                  password: { type: "string", format: "password", example: "password123" },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Dealer staff authenticated successfully",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer staff authenticated successfully" },
                    data: {
                      type: "object",
                      properties: {
                        accessToken: { type: "string", example: "eyJhbGciOi..." },
                        staff: {
                          type: "object",
                          properties: {
                            id: { type: "string", example: "stf_123" },
                            name: { type: "string", example: "Rajesh Kumar" },
                            email: { type: "string", example: "staff@dealerstore.com" },
                            dealerId: { type: "string", example: "dlr_456" },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          401: {
            description: "Invalid email or password",
            content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } },
          },
        },
      },
    },
    "/api/v1/devices/enroll": {
      post: {
        tags: ["Devices"],
        summary: "Initialize a secure device enrollment session and generate QR payload & OTP",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["loanId"],
                properties: {
                  loanId: { type: "string", example: "59102901-3810-4102-9102-120938109283" },
                  deviceId: { type: "string", example: "39201901-4810-4102-9102-920194810293" },
                  imei: { type: "string", example: "358941103948501" },
                  serialNumber: { type: "string", example: "SN920194810" },
                },
              },
            },
          },
        },
        responses: {
          201: {
            description: "Device enrollment session initialized successfully",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Device enrollment session initialized successfully" },
                    data: {
                      type: "object",
                      properties: {
                        sessionId: { type: "string", example: "sess_894104" },
                        otp: { type: "string", example: "849201" },
                        enrollmentToken: { type: "string", example: "ENR-89410401-4810-4102-9102-920194810293" },
                        expiresAt: { type: "string", format: "date-time" },
                        qrPayload: { type: "string", example: "{\"v\":1,\"tenantId\":\"...\"}" },
                      },
                    },
                  },
                },
              },
            },
          },
          400: { description: "Validation failed" },
          404: { description: "Loan or Device not found" },
        },
      },
    },
    "/api/v1/auth/refresh": {
      post: {
        tags: ["Authentication"],
        summary: "Exchange a valid Refresh Token for a rotated Access & Refresh Token pair",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["refreshToken"],
                properties: {
                  refreshToken: { type: "string", example: "e0ddb724-4f4a-4a24..." },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Token pair rotated successfully",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Token rotated successfully" },
                    data: {
                      type: "object",
                      properties: {
                        accessToken: { type: "string", example: "eyJhbGciOiJIUzI1Ni..." },
                        refreshToken: { type: "string", example: "a4f89d3a-2321-4f1..." },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/api/v1/auth/profile": {
      get: {
        tags: ["Authentication"],
        summary: "Get current authenticated user profile context",
        security: [{ BearerAuth: [] }],
        responses: {
          200: {
            description: "Profile context returned",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Profile retrieved successfully" },
                    data: {
                      type: "object",
                      properties: {
                        id: { type: "string", example: "usr-uuid-1234" },
                        email: { type: "string", example: "rohan.agarwal@nexlock.io" },
                        name: { type: "string", example: "Rohan Agarwal" },
                        roleId: { type: "string", example: "role-uuid-123" },
                        status: { type: "string", example: "active" },
                        mfaEnabled: { type: "boolean", example: true }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/auth/logout": {
      post: {
        tags: ["Authentication"],
        summary: "Revoke the active session",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["refreshToken"],
                properties: {
                  refreshToken: { type: "string", example: "e0ddb724-4f4a-4a24..." },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Logout completed",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Logout successful" },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/api/v1/auth/forgot-password": {
      post: {
        tags: ["Authentication"],
        summary: "Request a password reset link",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["email"],
                properties: {
                  email: { type: "string", format: "email", example: "rohan.agarwal@nexlock.io" },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Reset code generated",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Password reset link generated" },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/api/v1/auth/reset-password": {
      post: {
        tags: ["Authentication"],
        summary: "Submit new password using reset token",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["token", "password"],
                properties: {
                  token: { type: "string", example: "e0ddb724-4f4a-4a24..." },
                  password: { type: "string", example: "newSecurePassword123" },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Password reset complete",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Password reset completed successfully" },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/api/v1/auth/change-password": {
      post: {
        tags: ["Authentication"],
        summary: "Change account password from within active profile",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["currentPassword", "newPassword"],
                properties: {
                  currentPassword: { type: "string", example: "password123" },
                  newPassword: { type: "string", example: "brandNewPassword321" },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Password changed successfully",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Password changed successfully" },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/api/v1/dealers": {
      get: {
        tags: ["Dealers"],
        summary: "List all authorized dealers matching search and status parameters",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "search", in: "query", description: "Search query for dealer name, ID, contact, email or city", required: false, schema: { type: "string" } },
          { name: "status", in: "query", description: "Filter dealers by status (active, pending, suspended)", required: false, schema: { type: "string" } },
          { name: "page", in: "query", description: "Pagination page index (default 1)", required: false, schema: { type: "integer", default: 1 } },
          { name: "limit", in: "query", description: "Max items returned (default 10)", required: false, schema: { type: "integer", default: 10 } },
          { name: "sortBy", in: "query", description: "Sorting column key", required: false, schema: { type: "string", default: "createdAt" } },
          { name: "sortOrder", in: "query", description: "Ascending or descending order", required: false, schema: { type: "string", enum: ["asc", "desc"], default: "desc" } }
        ],
        responses: {
          200: {
            description: "Dealers list and pagination details",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealers list retrieved successfully" },
                    data: {
                      type: "array",
                      items: { $ref: "#/components/schemas/Dealer" }
                    },
                    meta: {
                      type: "object",
                      properties: {
                        total: { type: "integer", example: 4 },
                        page: { type: "integer", example: 1 },
                        limit: { type: "integer", example: 10 },
                        totalPages: { type: "integer", example: 1 }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      },
      post: {
        tags: ["Dealers"],
        summary: "Register and onboard a new authorized dealer",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name", "contact", "email", "phone", "city", "state"],
                properties: {
                  name: { type: "string", example: "Apollo Traders" },
                  contact: { type: "string", example: "Rajiv Malhotra" },
                  email: { type: "string", format: "email", example: "apollo.trade@nexlock.io" },
                  phone: { type: "string", example: "+91 8877665544" },
                  city: { type: "string", example: "Bengaluru" },
                  state: { type: "string", example: "KA" },
                  creditLimit: { type: "number", example: 500000 },
                  status: { type: "string", enum: ["active", "pending", "suspended"], default: "pending" }
                }
              }
            }
          },
        },
        responses: {
          201: {
            description: "Dealer registered successfully",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer created successfully" },
                    data: { $ref: "#/components/schemas/Dealer" }
                  }
                }
              }
            }
          },
          409: {
            description: "Dealer email or phone already exists",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" }
              }
            }
          }
        }
      }
    },
    "/api/v1/dealers/{id}": {
      get: {
        tags: ["Dealers"],
        summary: "Retrieve detailed profile for a single dealer by ID",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", description: "Dealer UUID", required: true, schema: { type: "string" } }
        ],
        responses: {
          200: {
            description: "Dealer detail payload",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer retrieved successfully" },
                    data: { $ref: "#/components/schemas/Dealer" }
                  }
                }
              }
            }
          },
          404: {
            description: "Dealer not found",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" }
              }
            }
          }
        }
      },
      put: {
        tags: ["Dealers"],
        summary: "Update dealer onboarding profile configurations",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", description: "Dealer UUID", required: true, schema: { type: "string" } }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  name: { type: "string", example: "Apollo Retailers" },
                  contact: { type: "string", example: "Rajiv Malhotra" },
                  email: { type: "string", format: "email", example: "apollo.retail@nexlock.io" },
                  phone: { type: "string", example: "+91 8877665544" },
                  city: { type: "string", example: "Bengaluru" },
                  state: { type: "string", example: "KA" },
                  creditLimit: { type: "number", example: 600000 },
                  status: { type: "string", enum: ["active", "pending", "suspended"] }
                }
              }
            }
          },
        },
        responses: {
          200: {
            description: "Dealer updated successfully",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer updated successfully" },
                    data: { $ref: "#/components/schemas/Dealer" }
                  }
                }
              }
            }
          }
        }
      },
      delete: {
        tags: ["Dealers"],
        summary: "Soft-delete a dealer (setting deletedAt timestamp)",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", description: "Dealer UUID", required: true, schema: { type: "string" } }
        ],
        responses: {
          200: {
            description: "Dealer marked deleted",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer soft-deleted successfully" },
                    data: {
                      type: "object",
                      properties: {
                        id: { type: "string", example: "dlr-uuid-1234" }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/dealers/{id}/suspend": {
      patch: {
        tags: ["Dealers"],
        summary: "Suspend a dealer account (blocks operations)",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", description: "Dealer UUID", required: true, schema: { type: "string" } }
        ],
        responses: {
          200: {
            description: "Dealer suspended",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer suspended successfully" },
                    data: { $ref: "#/components/schemas/Dealer" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/dealers/{id}/activate": {
      patch: {
        tags: ["Dealers"],
        summary: "Activate a pending or suspended dealer account",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", description: "Dealer UUID", required: true, schema: { type: "string" } }
        ],
        responses: {
          200: {
            description: "Dealer activated",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer activated successfully" },
                    data: { $ref: "#/components/schemas/Dealer" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/dealers/{dealerId}/staff": {
      get: {
        tags: ["Dealer Staff"],
        summary: "List all staff members for a dealer",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "dealerId", in: "path", description: "Dealer UUID", required: true, schema: { type: "string" } },
          { name: "search", in: "query", schema: { type: "string" } },
          { name: "status", in: "query", schema: { type: "string" } },
          { name: "page", in: "query", schema: { type: "integer", default: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", default: 10 } }
        ],
        responses: {
          200: {
            description: "List of staff members retrieved successfully",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer staff list retrieved successfully" },
                    data: {
                      type: "array",
                      items: { $ref: "#/components/schemas/DealerStaff" }
                    }
                  }
                }
              }
            }
          }
        }
      },
      post: {
        tags: ["Dealer Staff"],
        summary: "Create a new staff member under a dealer",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "dealerId", in: "path", description: "Dealer UUID", required: true, schema: { type: "string" } }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name", "email", "password"],
                properties: {
                  name: { type: "string", example: "Rohit Staff" },
                  email: { type: "string", format: "email", example: "rohit.staff@nexlock.io" },
                  password: { type: "string", example: "password123" },
                  permissions: { type: "array", items: { type: "string" }, example: ["customer.read"] }
                }
              }
            }
          }
        },
        responses: {
          201: {
            description: "Staff created successfully",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer staff created successfully" },
                    data: { $ref: "#/components/schemas/DealerStaff" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/dealers/{dealerId}/staff/{id}": {
      get: {
        tags: ["Dealer Staff"],
        summary: "Retrieve detailed dealer staff profile",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "dealerId", in: "path", description: "Dealer UUID", required: true, schema: { type: "string" } },
          { name: "id", in: "path", description: "Staff UUID", required: true, schema: { type: "string" } }
        ],
        responses: {
          200: {
            description: "Dealer staff profile retrieved",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer staff retrieved successfully" },
                    data: { $ref: "#/components/schemas/DealerStaff" }
                  }
                }
              }
            }
          }
        }
      },
      put: {
        tags: ["Dealer Staff"],
        summary: "Update dealer staff details",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "dealerId", in: "path", description: "Dealer UUID", required: true, schema: { type: "string" } },
          { name: "id", in: "path", description: "Staff UUID", required: true, schema: { type: "string" } }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  name: { type: "string", example: "Rohit Kumar Staff" },
                  permissions: { type: "array", items: { type: "string" }, example: ["customer.read", "device.read"] }
                }
              }
            }
          }
        },
        responses: {
          200: {
            description: "Staff updated",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer staff updated successfully" },
                    data: { $ref: "#/components/schemas/DealerStaff" }
                  }
                }
              }
            }
          }
        }
      },
      delete: {
        tags: ["Dealer Staff"],
        summary: "Soft-delete a staff member",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "dealerId", in: "path", description: "Dealer UUID", required: true, schema: { type: "string" } },
          { name: "id", in: "path", description: "Staff UUID", required: true, schema: { type: "string" } }
        ],
        responses: {
          200: {
            description: "Staff member deleted",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer staff deleted successfully" },
                    data: {
                      type: "object",
                      properties: {
                        id: { type: "string", example: "staff-uuid-123" }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/dealers/{dealerId}/staff/{id}/deactivate": {
      patch: {
        tags: ["Dealer Staff"],
        summary: "Deactivate a staff member",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "dealerId", in: "path", description: "Dealer UUID", required: true, schema: { type: "string" } },
          { name: "id", in: "path", description: "Staff UUID", required: true, schema: { type: "string" } }
        ],
        responses: {
          200: {
            description: "Staff member deactivated",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer staff deactivated successfully" },
                    data: { $ref: "#/components/schemas/DealerStaff" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/dealers/{dealerId}/staff/{id}/activate": {
      patch: {
        tags: ["Dealer Staff"],
        summary: "Activate a staff member",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "dealerId", in: "path", description: "Dealer UUID", required: true, schema: { type: "string" } },
          { name: "id", in: "path", description: "Staff UUID", required: true, schema: { type: "string" } }
        ],
        responses: {
          200: {
            description: "Staff member activated",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer staff activated successfully" },
                    data: { $ref: "#/components/schemas/DealerStaff" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/dealers/{dealerId}/staff/{id}/reset-password": {
      post: {
        tags: ["Dealer Staff"],
        summary: "Reset a staff member's password",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "dealerId", in: "path", description: "Dealer UUID", required: true, schema: { type: "string" } },
          { name: "id", in: "path", description: "Staff UUID", required: true, schema: { type: "string" } }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["password"],
                properties: {
                  password: { type: "string", example: "newpassword123" }
                }
              }
            }
          }
        },
        responses: {
          200: {
            description: "Staff password reset successfully",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Dealer staff password reset successfully" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/emis/generate": {
      post: {
        summary: "Generate EMI Schedule for a Loan",
        tags: ["EMI Engine"],
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["loanId"],
                properties: {
                  loanId: { type: "string", format: "uuid" }
                }
              }
            }
          }
        },
        responses: {
          201: { description: "EMI schedule generated successfully" }
        }
      }
    },
    "/api/v1/emis/loan/{loanId}": {
      get: {
        summary: "Retrieve EMI Schedule for a specific Loan",
        tags: ["EMI Engine"],
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "loanId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: {
          200: { description: "EMI schedule list" }
        }
      }
    },
    "/api/v1/emis": {
      get: {
        summary: "List EMI Installments",
        tags: ["EMI Engine"],
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "page", in: "query", schema: { type: "integer" } },
          { name: "limit", in: "query", schema: { type: "integer" } },
          { name: "status", in: "query", schema: { type: "string" } }
        ],
        responses: {
          200: { description: "List of EMI installments" }
        }
      }
    },
    "/api/v1/emis/summary": {
      get: {
        summary: "Get collection status summary for dashboard",
        tags: ["EMI Engine"],
        security: [{ BearerAuth: [] }],
        responses: {
          200: { description: "Collection totals and overdue counts" }
        }
      }
    },
    "/api/v1/emis/{id}/waive": {
      post: {
        summary: "Waive a specific EMI installment",
        tags: ["EMI Engine"],
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["remarks"],
                properties: { remarks: { type: "string" } }
              }
            }
          }
        },
        responses: {
          200: { description: "EMI waived successfully" }
        }
      }
    },
    "/api/v1/finance/payments": {
      post: {
        summary: "Record manual EMI collection",
        tags: ["Financial Engine"],
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["loanId", "amountReceived", "paymentMode", "collectedBy"],
                properties: {
                  loanId: { type: "string", format: "uuid" },
                  amountReceived: { type: "number" },
                  paymentMode: { type: "string", enum: ["CASH", "UPI", "BANK_TRANSFER", "RAZORPAY", "STRIPE"] },
                  paymentReference: { type: "string" },
                  collectedBy: { type: "string" },
                  remarks: { type: "string" }
                }
              }
            }
          }
        },
        responses: {
          201: { description: "Payment recorded successfully" }
        }
      }
    },
    "/api/v1/finance/loans/{id}/summary": {
      get: {
        summary: "Retrieve Loan financing summary details",
        tags: ["Financial Engine"],
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: {
          200: { description: "Loan principal/interest breakdown and payment progress" }
        }
      }
    },
    "/api/v1/devices": {
      get: {
        summary: "List all devices in inventory",
        tags: ["Device Management"],
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "page", in: "query", schema: { type: "integer" } },
          { name: "limit", in: "query", schema: { type: "integer" } },
          { name: "status", in: "query", schema: { type: "string" } },
          { name: "search", in: "query", schema: { type: "string" } }
        ],
        responses: {
          200: { description: "List of device hardware specifications" }
        }
      },
      post: {
        summary: "Register new hardware device in inventory",
        tags: ["Device Management"],
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["imei1", "serialNumber", "brand", "model", "dealerId"],
                properties: {
                  imei1: { type: "string" },
                  imei2: { type: "string" },
                  serialNumber: { type: "string" },
                  brand: { type: "string" },
                  model: { type: "string" },
                  dealerId: { type: "string" }
                }
              }
            }
          }
        },
        responses: {
          201: { description: "Device registered successfully" }
        }
      }
    },
    "/api/v1/devices/{id}/assign": {
      post: {
        summary: "Assign hardware device to borrower customer",
        tags: ["Device Management"],
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["customerId"],
                properties: {
                  customerId: { type: "string", format: "uuid" },
                  loanId: { type: "string", format: "uuid" },
                  remarks: { type: "string" }
                }
              }
            }
          }
        },
        responses: {
          201: { description: "Device assigned successfully" }
        }
      }
    },
    "/api/v1/devices/{id}/release": {
      post: {
        summary: "Release assigned device back to stock inventory",
        tags: ["Device Management"],
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["remarks"],
                properties: {
                  remarks: { type: "string" }
                }
              }
            }
          }
        },
        responses: {
          200: { description: "Device returned to stock successfully" }
        }
      }
    },
    "/api/v1/mdm/enroll/handshake": {
      post: {
        summary: "Android Agent Enrollment Handshake & Token Issue",
        tags: ["MDM Agent Protocol"],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  enrollmentToken: { type: "string", example: "ENR-89410401-4810-4102-9102-920194810293" },
                  otp: { type: "string", example: "849201" },
                  androidId: { type: "string", example: "9774d56d682e549c" },
                  deviceModel: { type: "string", example: "Galaxy S24 Ultra" },
                  manufacturer: { type: "string", example: "Samsung" },
                  androidVersion: { type: "string", example: "14" },
                  appVersion: { type: "string", example: "1.0.0" }
                }
              }
            }
          }
        },
        responses: {
          200: { description: "Handshake successful, deviceToken issued" }
        }
      }
    },
    "/api/v1/mdm/devices/heartbeat": {
      post: {
        summary: "Android Agent Periodic Telemetry Heartbeat",
        tags: ["MDM Agent Protocol"],
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  batteryLevel: { type: "integer", example: 85 },
                  isCharging: { type: "boolean", example: true },
                  networkType: { type: "string", example: "WIFI" },
                  appVersion: { type: "string", example: "1.0.0" }
                }
              }
            }
          }
        },
        responses: {
          200: { description: "Heartbeat received and telemetry recorded" }
        }
      }
    }
  },
};

router.use("/api-docs", swaggerUi.serve);
router.get("/api-docs", swaggerUi.setup(swaggerDocument));

export default router;
