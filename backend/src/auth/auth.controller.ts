import { AccountSecurityService } from './account-security.service';
import { announce, deviceOf, rolesText } from '../inbox/inbox-events';
import { AppLockService, validPin } from './app-lock.service';
import { Controller, Get, Post, Put, Body, UseGuards, Req, Res, UnauthorizedException, ForbiddenException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiBody } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { Public } from './decorators/public.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

@ApiTags('Authentification & Keycloak')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService, private readonly security: AccountSecurityService, private readonly appLock: AppLockService) {}

  private sessionCookie(request: Request, response: Response, token: string) {
    response.cookie('school_refresh', token, {
      httpOnly: true,
      secure: request.secure || request.headers['x-forwarded-proto'] === 'https',
      sameSite: 'lax',
      path: '/api/auth',
      // As long as the longest Keycloak session (90 days); Keycloak itself ends it after 30 days without use.
      maxAge: 90 * 24 * 60 * 60 * 1000,
    });
  }

  private refreshCookie(request: Request) {
    const raw = request.headers.cookie?.split(';').map((item) => item.trim()).find((item) => item.startsWith('school_refresh='));
    return raw ? decodeURIComponent(raw.slice('school_refresh='.length)) : '';
  }

  @Public()
  @Post('login')
  @ApiOperation({ summary: 'Connexion directe Keycloak (Obtention de token JWT)' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        username: { type: 'string', example: 'admin' },
        password: { type: 'string', example: 'admin123' },
      },
      required: ['username', 'password'],
    },
  })
  async login(@Body() body: { username: string; password: string; totp?: string }, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    // Two-step sign-in: an account with an authenticator app is asked for its code after the password.
    if (!body?.totp && await this.security.requiresOtp(await this.authService.resolveLogin(body?.username), request.ip || 'unknown')) {
      throw new UnauthorizedException({ code: 'TOTP_REQUIRED', message: 'Saisissez le code à 6 chiffres de votre application d’authentification.' });
    }
    const tokens = await this.authService.directLogin(body.username, body.password, body.totp);
    (request as Request & { user?: unknown }).user = tokens.user;
    const signedIn = tokens.user as { keycloakId?: string | null; firstName?: string; lastName?: string; username?: string | null; roles?: string[] };
    await this.appLock.passwordSignIn(signedIn?.keycloakId);
    if (signedIn?.keycloakId) {
      const name = [signedIn.firstName, signedIn.lastName].filter(Boolean).join(' ') || signedIn.username || body.username;
      announce({ sourceKey: `login:${signedIn.keycloakId}:${Date.now()}`, category: 'securite', audience: 'admin', actorId: signedIn.keycloakId, link: '/users',
        title: `Connexion : ${name}`, body: `${name}${signedIn.roles?.length ? ` (${rolesText(signedIn.roles)})` : ''} s’est connecté(e) — ${deviceOf(request.headers['user-agent'])} · IP ${(request.ip || 'inconnue').replace(/^::ffff:/, '')}.` });
    }
    this.sessionCookie(request, response, tokens.refresh_token);
    const { refresh_token: _refreshToken, ...publicTokens } = tokens;
    return publicTokens;
  }

  @Public()
  @Post('forgot-password')
  forgotPassword(@Body() body: { email: string }, @Req() request: Request) {
    return this.security.forgotPassword(body?.email, request.ip || 'unknown');
  }

  @Public()
  @Post('refresh')
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const token = this.refreshCookie(request);
    if (!token) throw new UnauthorizedException('Session expirée. Reconnectez-vous.');
    const tokens = await this.authService.refresh(token);
    this.sessionCookie(request, response, tokens.refresh_token);
    const { refresh_token: _refreshToken, ...publicTokens } = tokens;
    return publicTokens;
  }

  @Public()
  @Post('logout')
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const token = this.refreshCookie(request);
    response.clearCookie('school_refresh', { path: '/api/auth' });
    await this.authService.logout(token);
    return { loggedOut: true };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Profil de l\'utilisateur connecté (Keycloak + Base de données)' })
  async getProfile(@CurrentUser() user: any) {
    return this.authService.getProfile(user);
  }

  /** Unlock code and phone number of the signed-in account (whether they are set; never the code itself). */
  @Get('lock')
  @UseGuards(JwtAuthGuard)
  lockStatus(@CurrentUser() user: any) {
    return this.appLock.status(user);
  }

  @Put('pin')
  @UseGuards(JwtAuthGuard)
  setPin(@CurrentUser() user: any, @Body() body: { pin?: string; currentPin?: string }) {
    return this.appLock.setPin(user, body);
  }

  /** Forgotten code: the account's password allows a new code without signing out. */
  @Post('pin/reset')
  @UseGuards(JwtAuthGuard)
  async resetPin(@CurrentUser() user: any, @Body() body: { password?: string; totp?: string; pin?: string }, @Req() request: Request) {
    validPin(body?.pin);
    const username = await this.appLock.username(user);
    if (!body?.totp && await this.security.requiresOtp(username, request.ip || 'unknown')) {
      throw new ForbiddenException({ code: 'TOTP_REQUIRED', message: 'Saisissez aussi le code à 6 chiffres de votre application d’authentification.' });
    }
    await this.authService.checkPassword(username, String(body?.password || ''), body?.totp ? String(body.totp) : undefined);
    await this.appLock.passwordSignIn(user?.userId);
    return this.appLock.setPin(user, { pin: body?.pin });
  }

  @Post('pin/verify')
  @UseGuards(JwtAuthGuard)
  verifyPin(@CurrentUser() user: any, @Body() body: { pin?: string }) {
    return this.appLock.verifyPin(user, body?.pin);
  }

  @Put('phone')
  @UseGuards(JwtAuthGuard)
  savePhone(@CurrentUser() user: any, @Body() body: { phone?: string }) {
    return this.appLock.savePhone(user, body?.phone);
  }
}
